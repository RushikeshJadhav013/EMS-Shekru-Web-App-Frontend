import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { apiService } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/hooks/use-toast';
import { Calendar, CalendarDays, Clock, Users, Plus, Edit, Trash2, UserPlus, ArrowRight, AlertCircle, RefreshCw, Search, UserMinus, History, ChevronLeft, ChevronRight } from 'lucide-react';
import { format, addDays } from 'date-fns';
import { formatIST, formatDateIST, nowIST } from '@/utils/timezone';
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

export default function ShiftScheduleManagement() {
  const { user } = useAuth();
  const { t } = useLanguage();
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
  const [isWeeklyLoading, setIsWeeklyLoading] = useState(false);

  // Dialogs
  const [isShiftDialogOpen, setIsShiftDialogOpen] = useState(false);
  const [isEditShiftDialogOpen, setIsEditShiftDialogOpen] = useState(false);
  const [isAssignDialogOpen, setIsAssignDialogOpen] = useState(false);
  const [isReassignDialogOpen, setIsReassignDialogOpen] = useState(false);
  const [selectedShift, setSelectedShift] = useState<Shift | null>(null);
  const [selectedAssignment, setSelectedAssignment] = useState<ShiftAssignment | null>(null);
  const [selectedUsers, setSelectedUsers] = useState<number[]>([]);

  // Form data
  const [shiftFormData, setShiftFormData] = useState({
    name: '',
    start_time: '09:00',
    end_time: '18:00',
    description: '',
    is_active: true,
    department: '',
  });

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

  useEffect(() => {
    if (user?.role === 'admin' || user?.role === 'hr' || user?.role === 'manager' || user?.role === 'team_lead' || user?.role === 'teamlead') {
      loadDepartments();
    }
  }, [user]);

  const loadDepartments = async () => {
    try {
      const data = await apiService.getDepartmentNames();
      const validDepartmentNames = Array.from(
        new Set(
          (Array.isArray(data) ? data : [])
            .map((d: any) => (typeof d?.name === 'string' ? d.name.trim() : ''))
            .filter((name: string) => name.length > 0)
        )
      );
      setDepartmentsList(validDepartmentNames);
    } catch (error) {
      console.error('Failed to load departments:', error);
    }
  };
  useEffect(() => {
    if (!user) return;
    loadShifts();
    loadSchedule();
    setShiftsPage(1);
    setLeavesPage(1);
    setUnassignedPage(1);
  }, [user, selectedDate, selectedDepartmentFilter]);

  const loadShifts = async () => {
    if (!user) return;
    try {
      setIsLoading(true);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getShifts(dept);
      setShifts((data || []).filter((s: Shift) => s.is_active));
    } catch (error: any) {
      // Only show toast for non-network, non-unauthenticated errors
      if (
        error.message &&
        !error.message.includes('Cannot connect to backend') &&
        !error.message.includes('Not authenticated')
      ) {
        toast({
          title: 'Error',
          description: error.message || 'Failed to load shifts',
          variant: 'destructive',
        });
      }
      // Set empty array on error to prevent UI issues
      setShifts([]);
    } finally {
      setIsLoading(false);
    }
  };

  const loadSchedule = async () => {
    if (!user) return;
    try {
      setIsLoading(true);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getDepartmentSchedule(selectedDate, dept);
      setSchedule(data);
    } catch (error: any) {
      // Only show toast for non-network, non-unauthenticated errors
      if (
        error.message &&
        !error.message.includes('Cannot connect to backend') &&
        !error.message.includes('Not authenticated')
      ) {
        toast({
          title: 'Error',
          description: error.message || 'Failed to load schedule',
          variant: 'destructive',
        });
      }
      // Set null on error to prevent UI issues
      setSchedule(null);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredDailySchedule = useMemo(() => {
    if (!schedule) return null;

    const query = searchTerm.toLowerCase();

    // Filter shifts based on assignments
    const filteredShifts = schedule.shifts.map(shiftData => {
      const filteredAssignments = shiftData.assignments.filter(assignment => {
        const userName = assignment.user?.name?.toLowerCase() || '';
        const empId = assignment.user?.employee_id?.toLowerCase() || '';
        const matchesSearch = userName.includes(query) || empId.includes(query);
        const matchesDept = selectedDepartmentFilter === 'all' || assignment.user?.department === selectedDepartmentFilter;
        return matchesSearch && matchesDept;
      });

      return {
        ...shiftData,
        assignments: filteredAssignments,
        total_assigned: filteredAssignments.length
      };
    });

    // Filter unassigned users
    const filteredUnassigned = schedule.unassigned_users.filter(user => {
      const userName = user.name.toLowerCase();
      const empId = user.employee_id?.toLowerCase() || '';
      const matchesSearch = userName.includes(query) || empId.includes(query);
      const matchesDept = selectedDepartmentFilter === 'all' || user.department === selectedDepartmentFilter;
      return matchesSearch && matchesDept;
    });

    // Filter users on leave
    const filteredLeaves = schedule.users_on_leave.filter(user => {
      const userName = user.name.toLowerCase();
      const empId = user.employee_id?.toLowerCase() || '';
      const matchesSearch = userName.includes(query) || empId.includes(query);
      const matchesDept = selectedDepartmentFilter === 'all' || user.department === selectedDepartmentFilter;
      return matchesSearch && matchesDept;
    });

    return {
      ...schedule,
      shifts: filteredShifts,
      unassigned_users: filteredUnassigned,
      users_on_leave: filteredLeaves
    };
  }, [schedule, searchTerm, selectedDepartmentFilter]);

  const loadWeeklySchedule = async () => {
    if (!weekStartDate) {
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
      const data = await apiService.getDepartmentScheduleWeek(weekStartDate, weekEndDate, dept);
      setWeeklySchedule(data);
    } catch (error: any) {
      if (error.message && !error.message.includes('Cannot connect to backend')) {
        toast({
          title: 'Error',
          description: error.message || 'Failed to load weekly schedule',
          variant: 'destructive',
        });
      }
      setWeeklySchedule(null);
    } finally {
      setIsWeeklyLoading(false);
    }
  };

  const validateShiftData = () => {
    if (!shiftFormData.name || !shiftFormData.start_time || !shiftFormData.end_time) {
      toast({
        title: 'Validation Error',
        description: 'Please fill in all required fields',
        variant: 'destructive',
      });
      return false;
    }

    // Validate time format (HH:MM)
    const timeRegex = /^([01]?[0-9]|2[0-3]):[0-5][0-9]$/;
    if (!timeRegex.test(shiftFormData.start_time) || !timeRegex.test(shiftFormData.end_time)) {
      toast({
        title: 'Validation Error',
        description: 'Please enter valid time in HH:MM format',
        variant: 'destructive',
      });
      return false;
    }

    // Validate shift duration (supports overnight shifts)
    const [startHour, startMin] = shiftFormData.start_time.split(':').map(Number);
    const [endHour, endMin] = shiftFormData.end_time.split(':').map(Number);
    const startMinutes = startHour * 60 + startMin;
    const endMinutes = endHour * 60 + endMin;
    let durationMinutes = endMinutes - startMinutes;

    if (durationMinutes <= 0) {
      durationMinutes += 24 * 60; // allow overnight shifts by wrapping to next day
    }

    if (durationMinutes <= 0) {
      toast({
        title: 'Validation Error',
        description: 'Shift duration must be greater than 0 minutes',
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
    setSelectedShift(null);
  };

  const openEditDialog = (shift: Shift) => {
    setSelectedShift(shift);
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
      console.log('Creating shift with data:', shiftFormData);

      // Add timeout to prevent hanging
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Request timeout: Backend server may not be responding')), 10000)
      );

      const createPromise = apiService.createShift(shiftFormData);
      const result = await Promise.race([createPromise, timeoutPromise]);

      console.log('Shift created successfully:', result);
      toast({
        title: 'Success',
        description: 'Shift created successfully',
      });
      setIsShiftDialogOpen(false);
      resetShiftForm();
      loadShifts();
    } catch (error: any) {
      console.error('Error creating shift:', error);
      const errorMessage = error.message || 'Failed to create shift';
      toast({
        title: 'Error',
        description: errorMessage,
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
      console.log('Updating shift:', selectedShift.shift_id, shiftFormData);

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Request timeout: Backend server may not be responding')), 10000)
      );

      const updatePromise = apiService.updateShift(selectedShift.shift_id, shiftFormData);
      const result = await Promise.race([updatePromise, timeoutPromise]);

      console.log('Shift updated successfully:', result);
      toast({
        title: 'Success',
        description: 'Shift updated successfully',
      });
      setIsEditShiftDialogOpen(false);
      resetShiftForm();
      loadShifts();
    } catch (error: any) {
      console.error('Error updating shift:', error);
      const errorMessage = error.message || 'Failed to update shift';
      toast({
        title: 'Error',
        description: errorMessage,
        variant: 'destructive',
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteShift = async (shiftId: number) => {
    if (!confirm('Are you sure you want to delete this shift? This action cannot be undone.')) {
      return;
    }

    try {
      setIsDeleting(shiftId);
      await apiService.deleteShift(shiftId);
      toast({
        title: 'Success',
        description: 'Shift deleted successfully',
      });
      loadShifts();
    } catch (error: any) {
      console.error('Error deleting shift:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to delete shift',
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
      loadSchedule();
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to assign shift',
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
      loadSchedule();
    } catch (error: any) {
      toast({
        title: 'Error',
        description: error.message || 'Failed to reassign shift',
        variant: 'destructive',
      });
    }
  };

  const handleDeleteAssignment = async (assignmentId: number) => {
    if (!assignmentId || assignmentId <= 0) {
      toast({
        title: 'Error',
        description: 'Invalid assignment ID',
        variant: 'destructive',
      });
      return;
    }

    if (!confirm('Are you sure you want to remove this shift assignment?')) {
      return;
    }

    try {
      console.log('Deleting assignment with ID:', assignmentId);
      await apiService.deleteShiftAssignment(assignmentId);
      toast({
        title: 'Success',
        description: 'Assignment removed successfully',
      });
      loadSchedule();
    } catch (error: any) {
      console.error('Error deleting assignment:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to remove assignment',
        variant: 'destructive',
      });
    }
  };

  // Load schedule for the assignment date (used in Assign dialog)
  const loadAssignSchedule = async (date: string) => {
    if (!date) return;
    try {
      setIsLoadingAssignSchedule(true);
      // Clear the previous schedule so we don't use stale data for the wrong date
      setAssignSchedule(null);
      const dept = selectedDepartmentFilter === 'all' ? undefined : selectedDepartmentFilter;
      const data = await apiService.getDepartmentSchedule(date, dept);
      setAssignSchedule(data);
    } catch (error: any) {
      // Silently fail – user list may be empty but dialog still usable
      console.error('Failed to load schedule for assignment date:', error);
      setAssignSchedule(null);
    } finally {
      setIsLoadingAssignSchedule(false);
    }
  };

  const openAssignDialog = (shiftId?: number) => {
    const dateToLoad = assignFormData.assignment_date || selectedDate;
    if (shiftId) {
      setAssignFormData({ ...assignFormData, shift_id: shiftId, assignment_date: dateToLoad });
    } else {
      setAssignFormData((prev) => ({ ...prev, assignment_date: dateToLoad }));
    }
    // Ensure shifts are loaded before opening dialog
    if (shifts.length === 0) {
      loadShifts();
    }
    // Load the schedule for the target assignment date
    loadAssignSchedule(dateToLoad);
    setIsAssignDialogOpen(true);
  };

  const openReassignDialog = (assignment: ShiftAssignment) => {
    setSelectedAssignment(assignment);
    setIsReassignDialogOpen(true);
  };

  // Returns users available (not yet assigned) for the chosen assignment date
  const getAvailableUsers = () => {
    const targetDate = assignFormData.assignment_date;

    // Prioritize the assignment-specific schedule, but only if it matches the target date
    let src = assignSchedule;
    if (src && src.date !== targetDate) {
      src = null;
    }

    // In the dialog, we really only want the date-specific data
    if (!src) return [];

    const assignedUserIds = new Set(
      src.shifts.flatMap(s => s.assignments.map(a => a.user_id))
    );
    // All department users = assigned + unassigned + on_leave
    const allUsers = [
      ...src.unassigned_users,
      ...src.users_on_leave,
      ...src.shifts.flatMap(s => s.assignments.map(a => a.user).filter((u): u is User => !!u)),
    ];
    // Deduplicate
    const seen = new Set<number>();
    const uniqueUsers = allUsers.filter(u => {
      if (seen.has(u.user_id)) return false;
      seen.add(u.user_id);
      return true;
    });
    // Return only those NOT assigned on the chosen assignment date
    return uniqueUsers.filter(u => !assignedUserIds.has(u.user_id));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-6 border-2 border-[#000000] shadow-sm">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "30px", fontWeight: "bold" }} className="flex items-center gap-3">
              <Clock className="h-8 w-8 text-blue-600" />
              Shift Schedule Management
            </h1>
            <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="mt-1">
              Manage shift schedules and assignments for your department
            </p>
          </div>
          <Dialog open={isShiftDialogOpen} onOpenChange={(open) => {
            setIsShiftDialogOpen(open);
            if (!open) resetShiftForm();
          }}>
            <DialogTrigger asChild>
              <Button className="gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-md">
                <Plus className="h-4 w-4" />
                Create Shift
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Create New Shift</DialogTitle>
                <DialogDescription>
                  Define a new shift for your department
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="department">Department *</Label>
                  <Select
                    value={shiftFormData.department}
                    onValueChange={(value) => setShiftFormData({ ...shiftFormData, department: value })}
                  >
                    <SelectTrigger>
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
                </div>
                <div className="space-y-2">
                  <Label htmlFor="name">Shift Name *</Label>
                  <Input
                    id="name"
                    value={shiftFormData.name}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, name: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') })}
                    placeholder="e.g., Morning Shift, Evening Shift"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="start_time">Start Time *</Label>
                    <Input
                      id="start_time"
                      type="time"
                      value={shiftFormData.start_time}
                      onChange={(e) => setShiftFormData({ ...shiftFormData, start_time: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="end_time">End Time *</Label>
                    <Input
                      id="end_time"
                      type="time"
                      value={shiftFormData.end_time}
                      onChange={(e) => setShiftFormData({ ...shiftFormData, end_time: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Input
                    id="description"
                    value={shiftFormData.description}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, description: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') })}
                    placeholder="Optional description"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => {
                    setIsShiftDialogOpen(false);
                    resetShiftForm();
                  }}>
                    Cancel
                  </Button>
                  <Button onClick={handleCreateShift} disabled={isCreating}>
                    {isCreating ? 'Creating...' : 'Create Shift'}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {/* Edit Shift Dialog */}
          <Dialog open={isEditShiftDialogOpen} onOpenChange={(open) => {
            setIsEditShiftDialogOpen(open);
            if (!open) resetShiftForm();
          }}>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Edit Shift</DialogTitle>
                <DialogDescription>
                  Update shift details for your department
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="edit_department">Department *</Label>
                  <Select
                    value={shiftFormData.department}
                    onValueChange={(value) => setShiftFormData({ ...shiftFormData, department: value })}
                  >
                    <SelectTrigger id="edit_department">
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
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_name">Shift Name *</Label>
                  <Input
                    id="edit_name"
                    value={shiftFormData.name}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, name: e.target.value })}
                    placeholder="e.g., Morning Shift, Evening Shift"
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="edit_start_time">Start Time *</Label>
                    <Input
                      id="edit_start_time"
                      type="time"
                      value={shiftFormData.start_time}
                      onChange={(e) => setShiftFormData({ ...shiftFormData, start_time: e.target.value })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit_end_time">End Time *</Label>
                    <Input
                      id="edit_end_time"
                      type="time"
                      value={shiftFormData.end_time}
                      onChange={(e) => setShiftFormData({ ...shiftFormData, end_time: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="edit_description">Description</Label>
                  <Input
                    id="edit_description"
                    value={shiftFormData.description}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, description: e.target.value })}
                    placeholder="Optional description"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="edit_is_active"
                    checked={shiftFormData.is_active}
                    onChange={(e) => setShiftFormData({ ...shiftFormData, is_active: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300"
                  />
                  <Label htmlFor="edit_is_active" className="cursor-pointer">
                    Active Shift
                  </Label>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={() => {
                    setIsEditShiftDialogOpen(false);
                    resetShiftForm();
                  }}>
                    Cancel
                  </Button>
                  <Button onClick={handleUpdateShift} disabled={isUpdating}>
                    {isUpdating ? 'Updating...' : 'Update Shift'}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <SummaryCard
          title="Total Shifts"
          value={shifts.length}
          icon={Clock}
          iconColor="text-blue-600"
          iconBg="bg-blue-50"
        />
        <SummaryCard
          title="Assigned Users"
          value={schedule?.shifts.reduce((acc, s) => acc + s.total_assigned, 0) || 0}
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

      <Tabs value={viewMode} onValueChange={(value) => setViewMode(value as 'daily' | 'weekly')} className="space-y-6">
        <div className="flex justify-center">
          <TabsList>
            <TabsTrigger value="daily" className="data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-sm" style={{ fontSize: "14px" }}>Daily View</TabsTrigger>
            <TabsTrigger value="weekly" className="data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm" style={{ color: "#000000", fontSize: "14px" }}>Weekly View</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="daily" className="space-y-6">
          {/* Date Selector */}
          <Card>
            <CardHeader>
              <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                <Calendar className="h-5 w-5" />
                Select Date
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="daily_date" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Select Date</Label>
                  <Input
                    id="daily_date"
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))}
                    style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="w-[200px] h-11"
                  />
                </div>
                {(user?.role === 'admin' || user?.role === 'hr' || user?.role === 'manager' || user?.role === 'team_lead' || user?.role === 'teamlead') && (
                  <div className="flex flex-col gap-2">
                    <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Department</Label>
                    <Select value={selectedDepartmentFilter} onValueChange={setSelectedDepartmentFilter}>
                      <SelectTrigger className="w-[180px] h-11">
                        <SelectValue placeholder="All Departments" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departmentsList
                          .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                          .map((dept) => (
                            <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="flex flex-col gap-2 flex-1 min-w-[200px]">
                  <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Search User</Label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                    <Input
                      placeholder="Search by name, ID..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))}
                      style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="pl-10 h-11"
                    />
                  </div>
                </div>
                <Button onClick={loadSchedule} className="h-11 shadow-md bg-blue-600 hover:bg-blue-700 text-white border-transparent" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px" }}>
                  Load Schedule
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Empty State - No Schedule Data */}
          {!schedule && !isLoading && (
            <Card>
              <CardContent className="py-12 text-center">
                <AlertCircle className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <h3 className="text-lg font-semibold mb-2">No Schedule Data</h3>
                <p className="text-muted-foreground mb-4">
                  Unable to load shift schedule. Please check your connection and try again.
                </p>
                <Button onClick={() => { loadShifts(); loadSchedule(); }} variant="outline">
                  Retry
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Schedule View */}
          {filteredDailySchedule && (
            <Tabs defaultValue="schedule" className="space-y-4">
              <div className="flex justify-center">
                <TabsList>
                  <TabsTrigger value="schedule" className="data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:shadow-sm" style={{ fontSize: "14px" }}>Shift Schedule</TabsTrigger>
                  <TabsTrigger value="leaves" className="data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm" style={{ color: "#000000", fontSize: "14px" }}>On Leave</TabsTrigger>
                  <TabsTrigger value="unassigned" className="data-[state=active]:bg-white data-[state=active]:text-slate-900 data-[state=active]:shadow-sm" style={{ color: "#000000", fontSize: "14px" }}>Unassigned Users</TabsTrigger>
                </TabsList>
              </div>

              <TabsContent value="schedule" className="space-y-4">
                {filteredDailySchedule.shifts.slice((shiftsPage - 1) * ITEMS_PER_PAGE, shiftsPage * ITEMS_PER_PAGE).map((shiftData) => (
                  <Card key={shiftData.shift.shift_id}>
                    <CardHeader>
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                            <Clock className="h-5 w-5" />
                            {shiftData.shift.name}
                          </CardTitle>
                          <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px" }}>
                            <span style={{ color: "#000000", fontSize: "12px" }}>{shiftData.shift.start_time} - {shiftData.shift.end_time}</span>
                            {shiftData.shift.description && (
                              <span style={{ color: "#000000", fontSize: "14px" }}>{` • ${shiftData.shift.description}`}</span>
                            )}
                          </CardDescription>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="secondary" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>
                            {shiftData.total_assigned} assigned
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            className="bg-blue-600 hover:bg-blue-700 text-white border-transparent shadow-md"
                            style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px" }}
                            onClick={() => openAssignDialog(shiftData.shift.shift_id)}
                          >
                            <UserPlus className="h-4 w-4 mr-2" />
                            Assign Users
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 w-9 p-0 hover:bg-blue-50 border-blue-200"
                            onClick={() => openEditDialog(shiftData.shift)}
                            title="Edit Shift"
                          >
                            <Edit className="h-4 w-4 text-blue-600" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-9 w-9 p-0 hover:bg-red-50 border-red-200"
                            onClick={() => handleDeleteShift(shiftData.shift.shift_id)}
                            disabled={isDeleting === shiftData.shift.shift_id}
                            title="Delete Shift"
                          >
                            <Trash2 className="h-4 w-4 text-red-600" />
                          </Button>
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent>
                      {shiftData.assignments.length > 0 ? (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>EMPLOYEE</TableHead>
                              <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>EMPLOYEE ID</TableHead>
                              <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>DESIGNATION</TableHead>
                              <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>NOTES</TableHead>
                              <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>ACTIONS</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {shiftData.assignments.map((assignment) => (
                              <TableRow key={assignment.assignment_id}>
                                <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                                  {assignment.user?.name || 'Unknown'}
                                </TableCell>
                                <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{assignment.user?.employee_id || 'N/A'}</TableCell>
                                <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{assignment.user?.designation || 'N/A'}</TableCell>
                                <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{assignment.notes || '-'}</TableCell>
                                <TableCell>
                                  <div className="flex items-center gap-2">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-8 w-8 p-0 hover:bg-blue-100"
                                      onClick={() => openReassignDialog(assignment)}
                                      title="Reassign"
                                    >
                                      <ArrowRight className="h-4 w-4 text-blue-600" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      onClick={() => handleDeleteAssignment(assignment.assignment_id)}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      ) : (
                        <div className="text-center py-8 text-muted-foreground">
                          No assignments for this shift
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))}

                {filteredDailySchedule.shifts.length > ITEMS_PER_PAGE && (
                  <div className="flex items-center justify-center gap-2 mt-4 py-4">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setShiftsPage(p => Math.max(1, p - 1))}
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
                      onClick={() => setShiftsPage(p => Math.min(Math.ceil(filteredDailySchedule.shifts.length / ITEMS_PER_PAGE), p + 1))}
                      disabled={shiftsPage === Math.ceil(filteredDailySchedule.shifts.length / ITEMS_PER_PAGE)}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="leaves">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <AlertCircle className="h-5 w-5 text-orange-500" />
                      Users on Leave
                    </CardTitle>
                    <CardDescription>
                      Users who are on approved leave for {formatDateIST(selectedDate, 'MMM dd, yyyy')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {filteredDailySchedule.users_on_leave.length > 0 ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Name</TableHead>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>EMPLOYEE ID</TableHead>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>DESIGNATION</TableHead>
                            <TableHead>Status</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredDailySchedule.users_on_leave.slice((leavesPage - 1) * ITEMS_PER_PAGE, leavesPage * ITEMS_PER_PAGE).map((user) => (
                            <TableRow key={user.user_id}>
                              <TableCell className="font-medium">{user.name}</TableCell>
                              <TableCell>{user.employee_id || 'N/A'}</TableCell>
                              <TableCell>{user.designation || 'N/A'}</TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-orange-600">
                                  On Leave
                                </Badge>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <div className="text-center py-8 text-muted-foreground">
                        No users on leave for this date
                      </div>
                    )}
                    {filteredDailySchedule.users_on_leave.length > ITEMS_PER_PAGE && (
                      <div className="flex items-center justify-center gap-2 mt-4 py-4 border-t">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setLeavesPage(p => Math.max(1, p - 1))}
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
                          onClick={() => setLeavesPage(p => Math.min(Math.ceil(filteredDailySchedule.users_on_leave.length / ITEMS_PER_PAGE), p + 1))}
                          disabled={leavesPage === Math.ceil(filteredDailySchedule.users_on_leave.length / ITEMS_PER_PAGE)}
                        >
                          <ChevronRight className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="unassigned">
                <Card>
                  <CardHeader>
                    <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                      <Users className="h-5 w-5 text-blue-500" />
                      Unassigned Users
                    </CardTitle>
                    <CardDescription>
                      Users who are not assigned to any shift for {formatDateIST(selectedDate, 'MMM dd, yyyy')}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    {filteredDailySchedule.unassigned_users.length > 0 ? (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>NAME</TableHead>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>EMPLOYEE ID</TableHead>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>DESIGNATION</TableHead>
                            <TableHead style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>ACTIONS</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {filteredDailySchedule.unassigned_users.slice((unassignedPage - 1) * ITEMS_PER_PAGE, unassignedPage * ITEMS_PER_PAGE).map((user) => (
                            <TableRow key={user.user_id}>
                              <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{user.name}</TableCell>
                              <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{user.employee_id || 'N/A'}</TableCell>
                              <TableCell style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{user.designation || 'N/A'}</TableCell>
                              <TableCell>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 w-8 p-0 hover:bg-blue-100"
                                  onClick={() => {
                                    setSelectedUsers([user.user_id]);
                                    setIsAssignDialogOpen(true);
                                  }}
                                  title="Assign"
                                >
                                  <UserPlus className="h-4 w-4 text-blue-600" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    ) : (
                      <div className="text-center py-8 text-muted-foreground">
                        All users are assigned to shifts
                      </div>
                    )}
                    {filteredDailySchedule.unassigned_users.length > ITEMS_PER_PAGE && (
                      <div className="flex items-center justify-center gap-2 mt-4 py-4 border-t">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setUnassignedPage(p => Math.max(1, p - 1))}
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
                          onClick={() => setUnassignedPage(p => Math.min(Math.ceil(filteredDailySchedule.unassigned_users.length / ITEMS_PER_PAGE), p + 1))}
                          disabled={unassignedPage === Math.ceil(filteredDailySchedule.unassigned_users.length / ITEMS_PER_PAGE)}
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

        <TabsContent value="weekly" className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                <CalendarDays className="h-5 w-5" />
                Select Week Range
              </CardTitle>
              <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                Choose the start and end dates to generate a weekly calendar of shifts.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="week_start" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Week Start *</Label>
                  <Input
                    id="week_start"
                    type="date"
                    value={weekStartDate}
                    onChange={(e) => {
                      setWeekStartDate(e.target.value);
                      if (!weekEndDate) {
                        setWeekEndDate(format(addDays(new Date(e.target.value), 6), 'yyyy-MM-dd'));
                      }
                    }}
                    className="w-[200px] h-11"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="week_end" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Week End</Label>
                  <Input
                    id="week_end"
                    type="date"
                    value={weekEndDate}
                    min={weekStartDate}
                    onChange={(e) => setWeekEndDate(e.target.value)}
                    className="w-[200px] h-11"
                  />
                </div>
                {(user?.role === 'admin' || user?.role === 'hr' || user?.role === 'manager' || user?.role === 'team_lead' || user?.role === 'teamlead') && (
                  <div className="flex flex-col gap-2">
                    <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Department</Label>
                    <Select value={selectedDepartmentFilter} onValueChange={setSelectedDepartmentFilter}>
                      <SelectTrigger className="w-[180px] h-11">
                        <SelectValue placeholder="All Departments" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departmentsList
                          .filter((dept) => typeof dept === 'string' && dept.trim().length > 0)
                          .map((dept) => (
                            <SelectItem key={dept} value={dept}>{dept}</SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <Button onClick={loadWeeklySchedule} disabled={isWeeklyLoading} className="h-11 shadow-md bg-blue-600 hover:bg-blue-700 text-white border-transparent" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px" }}>
                  {isWeeklyLoading ? 'Loading...' : 'Load Weekly Schedule'}
                </Button>
              </div>
            </CardContent>
          </Card>

          {isWeeklyLoading && (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                <RefreshCw className="h-8 w-8 mx-auto mb-3 animate-spin opacity-50" />
                Generating weekly schedule...
              </CardContent>
            </Card>
          )}

          {!isWeeklyLoading && weeklySchedule && (
            <div className="space-y-4">
              <Card className="border border-dashed">
                <CardHeader>
                  <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                    <CalendarDays className="h-5 w-5" />
                    {formatDateIST(weeklySchedule.start_date, 'MMM dd, yyyy')} - {formatDateIST(weeklySchedule.end_date, 'MMM dd, yyyy')}
                  </CardTitle>
                  <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                    {weeklySchedule.days.length} days of coverage • {weeklySchedule.department} department
                  </CardDescription>
                </CardHeader>
              </Card>

              {weeklySchedule.days.map((day) => (
                <Card key={day.date}>
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <div>
                        <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="flex items-center gap-2">
                          <Calendar className="h-5 w-5" />
                          {formatDateIST(day.date, 'EEEE, MMM dd')}
                        </CardTitle>
                        <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                          {day.shifts.length} shifts • {day.users_on_leave.length} on leave
                        </CardDescription>
                      </div>
                      <Badge variant="secondary" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>
                        {day.unassigned_users.length} unassigned
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {day.shifts.map((shiftData) => (
                      <div key={`${day.date}-${shiftData.shift.shift_id}`} className="rounded-lg border p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{shiftData.shift.name}</p>
                            <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                              {shiftData.shift.start_time} - {shiftData.shift.end_time}
                              {shiftData.shift.description && ` • ${shiftData.shift.description}`}
                            </p>
                          </div>
                          <Badge variant="outline" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>{shiftData.total_assigned} assigned</Badge>
                        </div>
                        {shiftData.assignments.length > 0 ? (
                          <div className="space-y-2">
                            {shiftData.assignments.map((assignment) => (
                              <div key={assignment.assignment_id} className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-sm">
                                <div>
                                  <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{assignment.user?.name || 'Unknown'}</p>
                                  <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>
                                    {assignment.user?.designation || 'N/A'}
                                  </p>
                                </div>
                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{assignment.user?.employee_id || 'N/A'}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-muted-foreground">No assignments for this shift</p>
                        )}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {!isWeeklyLoading && !weeklySchedule && (
            <Card>
              <CardContent className="py-12 text-center text-muted-foreground">
                Select a start date and generate a weekly schedule to see coverage.
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>


      {/* Assign Users Dialog */}
      <Dialog open={isAssignDialogOpen} onOpenChange={setIsAssignDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Assign Users to Shift</DialogTitle>
            <DialogDescription>
              Select users to assign to a shift
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="shift_select">Shift *</Label>
              {shifts.length === 0 ? (
                <div className="p-3 rounded-lg border border-yellow-200 bg-yellow-50 dark:bg-yellow-950/20 dark:border-yellow-800">
                  <p className="text-sm text-yellow-800 dark:text-yellow-200">
                    No shifts available. Please create a shift first.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={loadShifts}
                    className="mt-2"
                  >
                    Reload Shifts
                  </Button>
                </div>
              ) : (
                <Select
                  value={assignFormData.shift_id > 0 ? assignFormData.shift_id.toString() : ''}
                  onValueChange={(value) => setAssignFormData({ ...assignFormData, shift_id: parseInt(value) })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select a shift" />
                  </SelectTrigger>
                  <SelectContent>
                    {shifts
                      .filter((shift) => shift.shift_id !== undefined && shift.shift_id !== null && String(shift.shift_id).trim() !== '')
                      .map((shift) => (
                        <SelectItem key={shift.shift_id} value={shift.shift_id.toString()}>
                          {shift.name} ({shift.start_time} - {shift.end_time})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="assignment_date">Date *</Label>
              <Input
                id="assignment_date"
                type="date"
                value={assignFormData.assignment_date}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setAssignFormData({ ...assignFormData, assignment_date: newDate });
                  // Reload available employees for the newly selected date
                  loadAssignSchedule(newDate);
                }}
              />
            </div>
            <div className="space-y-2">
              <Label>Available Users</Label>
              <div className="border rounded-lg p-4 max-h-60 overflow-y-auto">
                {isLoadingAssignSchedule ? (
                  <div className="text-center py-4 text-muted-foreground">
                    Loading employees for selected date...
                  </div>
                ) : (
                  <>
                    {getAvailableUsers().map((user) => (
                      <div key={user.user_id} className="flex items-center justify-between py-2 border-b last:border-b-0">
                        <div>
                          <div className="font-medium">{user.name}</div>
                          <div className="text-sm text-muted-foreground">
                            {user.employee_id || 'N/A'} • {user.designation || 'N/A'}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={selectedUsers.includes(user.user_id) ? 'default' : 'outline'}
                          onClick={() => {
                            if (selectedUsers.includes(user.user_id)) {
                              setSelectedUsers(selectedUsers.filter(id => id !== user.user_id));
                            } else {
                              setSelectedUsers([...selectedUsers, user.user_id]);
                            }
                          }}
                        >
                          {selectedUsers.includes(user.user_id) ? 'Selected' : 'Select'}
                        </Button>
                      </div>
                    ))}
                    {getAvailableUsers().length === 0 && (
                      <div className="text-center py-4 text-muted-foreground">
                        All employees are already assigned for this date
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="notes">Notes (Optional)</Label>
              <Input
                id="notes"
                value={assignFormData.notes}
                onChange={(e) => setAssignFormData({ ...assignFormData, notes: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') })}
                placeholder="Optional notes about this assignment"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setIsAssignDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleAssignShift} disabled={isCreating || !selectedUsers.length}>
                {isCreating ? 'Assigning...' : `Assign ${selectedUsers.length} User(s)`}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reassign Dialog */}
      <Dialog open={isReassignDialogOpen} onOpenChange={setIsReassignDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reassign Shift</DialogTitle>
            <DialogDescription>
              Move this user to a different shift
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {selectedAssignment && (
              <>
                <div className="p-4 bg-muted rounded-lg">
                  <div className="font-medium">{selectedAssignment.user?.name}</div>
                  <div className="text-sm text-muted-foreground">
                    Currently assigned to: {selectedAssignment.shift?.name}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>New Shift *</Label>
                  <Select
                    onValueChange={(value) => {
                      if (selectedAssignment) {
                        handleReassignShift(selectedAssignment.assignment_id, parseInt(value));
                      }
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select a new shift" />
                    </SelectTrigger>
                    <SelectContent>
                      {shifts
                        .filter((s) => s.shift_id !== selectedAssignment.shift_id && s.shift_id !== undefined && s.shift_id !== null && String(s.shift_id).trim() !== '')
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
        </DialogContent>
      </Dialog>
    </div>
  );
}
