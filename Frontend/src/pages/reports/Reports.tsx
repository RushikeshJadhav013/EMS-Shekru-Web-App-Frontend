import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  FileText,
  Download,
  TrendingUp,
  TrendingDown,
  Users,
  Clock,
  Target,
  Award,
  Calendar,
  BarChart3,
  PieChart,
  Activity,
  Filter,
  FileSpreadsheet,
  Star,
  Edit,
  Check,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Calendar as CalendarIcon
} from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { apiService, API_BASE_URL } from '@/lib/api';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/contexts/AuthContext';
import {
  formatCalendarYMD,
  formatInstantInIST,
  getCalendarMonthBoundsYMD,
  getISTYearMonthDay,
} from '@/utils/istCalendar';
import { useSyncedISTMinuteDate } from '@/hooks/useServerTime';
import { toast } from '@/hooks/use-toast';
import SummaryCard from '@/components/ui/SummaryCard';
import RatingDialog, { EmployeeRating } from '@/components/rating/RatingDialog';
import ExportDialog from '@/components/reports/ExportDialog';
import V2Overlay from '@/components/ui/V2Overlay';

interface EmployeePerformance {
  id: string;
  employeeId: string;
  name: string;
  department: string;
  role: string;
  attendanceScore: number;
  taskCompletionRate: number;
  productivity: number;
  qualityScore: number;
  overallRating: number;
  month: string;
  completedTasks?: number;
  totalTasks?: number;
  attendanceDays?: number;
  workingDays?: number;
  taskEfficiency?: number;
}

interface DepartmentMetrics {
  department: string;
  totalEmployees: number;
  avgProductivity: number;
  avgAttendance: number;
  tasksCompleted: number;
  tasksPending: number;
  performanceScore: number;
}

const CORE_DEPARTMENTS = [
  'Engineering',
  'Product',
  'Design',
  'Marketing',
  'Sales',
  'HR',
  'Human Resources',
  'Finance',
  'Operations',
  'Legal',
  'Customer Support',
  'IT',
  'Administration',
  'Management'
];

const getDepartmentCardTheme = (departmentName: string) => {
  const name = (departmentName || '').toLowerCase().trim();
  if (name.includes('eng') || name.includes('tech') || name.includes('dev') || name.includes('it')) {
    return {
      cardBorder: 'border-2 border-blue-500 hover:border-blue-600 dark:border-blue-400',
      cardBg: 'bg-gradient-to-br from-blue-50/90 via-sky-50/40 to-white dark:from-blue-950/40 dark:via-slate-900/70 dark:to-slate-900',
      iconBg: 'bg-blue-100 dark:bg-blue-900/50',
      iconColor: 'text-blue-600 dark:text-blue-400',
      memberBoxBorder: 'border-blue-200/90 dark:border-blue-800/60',
      progressFill: 'bg-blue-600',
    };
  }
  if (name.includes('fin') || name.includes('account')) {
    return {
      cardBorder: 'border-2 border-emerald-500 hover:border-emerald-600 dark:border-emerald-400',
      cardBg: 'bg-gradient-to-br from-emerald-50/90 via-teal-50/40 to-white dark:from-emerald-950/40 dark:via-slate-900/70 dark:to-slate-900',
      iconBg: 'bg-emerald-100 dark:bg-emerald-900/50',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      memberBoxBorder: 'border-emerald-200/90 dark:border-emerald-800/60',
      progressFill: 'bg-emerald-600',
    };
  }
  if (name.includes('sale') || name.includes('market') || name.includes('growth')) {
    return {
      cardBorder: 'border-2 border-purple-500 hover:border-purple-600 dark:border-purple-400',
      cardBg: 'bg-gradient-to-br from-purple-50/90 via-fuchsia-50/40 to-white dark:from-purple-950/40 dark:via-slate-900/70 dark:to-slate-900',
      iconBg: 'bg-purple-100 dark:bg-purple-900/50',
      iconColor: 'text-purple-600 dark:text-purple-400',
      memberBoxBorder: 'border-purple-200/90 dark:border-purple-800/60',
      progressFill: 'bg-purple-600',
    };
  }
  return {
    cardBorder: 'border-2 border-indigo-400 hover:border-indigo-500 dark:border-indigo-400',
    cardBg: 'bg-gradient-to-br from-indigo-50/80 via-slate-50/40 to-white dark:from-indigo-950/40 dark:via-slate-900/70 dark:to-slate-900',
    iconBg: 'bg-indigo-100 dark:bg-indigo-900/50',
    iconColor: 'text-indigo-600 dark:text-indigo-400',
    memberBoxBorder: 'border-indigo-200/90 dark:border-indigo-800/60',
    progressFill: 'bg-indigo-600',
  };
};

export default function Reports() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const syncedNow = useSyncedISTMinuteDate();
  const { month: initialIstMonth, year: initialIstYear } = getISTYearMonthDay();
  const [selectedMonth, setSelectedMonth] = useState(String(initialIstMonth - 1));
  const [selectedYear, setSelectedYear] = useState(String(initialIstYear));
  const [yearOpen, setYearOpen] = useState(false);

  // Check URL for tab parameter
  const urlParams = new URLSearchParams(window.location.search);
  const tabParam = urlParams.get('tab');
  const [selectedReportType, setSelectedReportType] = useState(tabParam || 'performance');
  const [ratingDialogOpen, setRatingDialogOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeePerformance | null>(null);
  const [employeeRatings, setEmployeeRatings] = useState<Record<string, EmployeeRating>>({});
  const [expandedDepartments, setExpandedDepartments] = useState<Set<string>>(new Set());
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportEmployee, setExportEmployee] = useState<{ id: string; name: string; employee_id?: string } | null>(null);

  // State for API data
  const [employeePerformance, setEmployeePerformance] = useState<EmployeePerformance[]>([]);
  const [departmentMetrics, setDepartmentMetrics] = useState<DepartmentMetrics[]>([]);
  const [executiveSummary, setExecutiveSummary] = useState<any>(null);
  const [departments, setDepartments] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [perfPage, setPerfPage] = useState(1);
  const [deptPage, setDeptPage] = useState(1);
  const ITEMS_PER_PAGE_PERF = 5;
  const ITEMS_PER_PAGE_DEPT = 6;


  // Load ratings from localStorage on mount
  useEffect(() => {
    const savedRatings = localStorage.getItem('employeeRatings');
    if (savedRatings) {
      setEmployeeRatings(JSON.parse(savedRatings));
    }
  }, []);

  // Save ratings to localStorage whenever they change
  useEffect(() => {
    if (Object.keys(employeeRatings).length > 0) {
      localStorage.setItem('employeeRatings', JSON.stringify(employeeRatings));
    }
  }, [employeeRatings]);

  // Load departments list once on mount
  useEffect(() => {
    loadDepartments();
  }, []);

  // Load report data when filters change
  useEffect(() => {
    loadReportData();
    setPerfPage(1);
    setDeptPage(1);
  }, [selectedMonth, selectedYear]);

  const loadDepartments = async () => {
    try {
      const data = await apiService.getReportDepartments();
      if (data && data.departments) {
        // Unique and sorted departments
        const deptList = Array.from(new Set(data.departments))
          .filter(Boolean)
          .sort() as string[];
        setDepartments(deptList);
      }
    } catch (error) {
      console.error('Failed to load departments list:', error);
    }
  };

  const loadReportData = async () => {
    setIsLoading(true);
    try {
      const month = parseInt(selectedMonth) + 1; // Convert to 1-indexed for API
      const year = parseInt(selectedYear);

      // Fetch all data in parallel using apiService
      const [empData, deptData, summaryData] = await Promise.all([
        apiService.getEmployeePerformance({
          month,
          year
        }),
        apiService.getDepartmentMetrics({ month, year }),
        apiService.getExecutiveSummary({ month, year }),
      ]);

      // Handle employee performance
      if (empData && empData.employees) {
        const rawEmployees = empData.employees || [];

        // Map raw API data to EmployeePerformance interface with robust fallbacks
        const employees = rawEmployees.map((emp: any): EmployeePerformance => ({
          id: emp.id || emp.user_id || emp.employeeId || '',
          employeeId: emp.employeeId || emp.employee_id || emp.id || '',
          name: emp.name || 'Unknown',
          department: emp.department || emp.department_name || 'No Department',
          role: emp.role || 'Staff',
          attendanceScore: Math.round(emp.attendanceScore || emp.attendance_score || 0),
          taskCompletionRate: Math.round(emp.taskCompletionRate || emp.task_completion_rate || emp.taskCompletionScore || emp.task_completion_score || 0),
          productivity: emp.productivity || emp.productivity_score || 0,
          qualityScore: emp.qualityScore || emp.quality_score || 0,
          overallRating: emp.overallRating || emp.overall_rating || 0,
          month: emp.month || selectedMonth,
          completedTasks: emp.completedTasks || emp.completed_tasks || 0,
          totalTasks: emp.totalTasks || emp.total_tasks || 0,
          attendanceDays: emp.attendanceDays || emp.attendance_days || 0,
          workingDays: emp.workingDays || emp.working_days || 0,
          taskEfficiency: emp.taskEfficiency || emp.task_efficiency || 0
        }));

        setEmployeePerformance(employees);
      } else {
        setEmployeePerformance([]);
      }

      // Handle department metrics
      if (deptData && deptData.departments) {
        setDepartmentMetrics(deptData.departments);

        // Update departments list if it's still empty or to ensure we have any new ones from metrics
        if (departments.length === 0) {
          const metricsDepts = deptData.departments.map((d: any) => d.department).filter(Boolean);
          const employeeDepts = empData?.employees?.map((e: any) => e.department || e.department_name).filter(Boolean) || [];

          const allDepts = Array.from(new Set([...metricsDepts, ...employeeDepts]))
            .filter(dept => dept && !dept.includes(','))
            .sort() as string[];

          setDepartments(allDepts);
        }
      } else {
        setDepartmentMetrics([]);
      }

      // Handle executive summary
      if (summaryData) {
        setExecutiveSummary(summaryData);
      } else {
        setExecutiveSummary(null);
      }
    } catch (error) {
      console.error('Failed to load report data:', error);
      setEmployeePerformance([]);
      setDepartmentMetrics([]);
      setExecutiveSummary(null);
      toast({
        title: 'Error',
        description: 'Failed to load report data. Please check if backend is running.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveRating = (rating: EmployeeRating) => {
    setEmployeeRatings(prev => ({
      ...prev,
      [rating.employeeId]: rating
    }));
  };

  const openRatingDialog = (employee: EmployeePerformance) => {
    setSelectedEmployee(employee);
    setRatingDialogOpen(true);
  };

  const getEmployeeRating = (employeeId: string) => {
    return employeeRatings[employeeId];
  };

  const calculateProductivity = (employeeId: string) => {
    const rating = getEmployeeRating(employeeId);
    if (!rating) return 0;
    return (rating.productivityRating / 5) * 100;
  };

  const calculateQualityScore = (employeeId: string) => {
    const rating = getEmployeeRating(employeeId);
    if (!rating) return 0;
    return (rating.qualityRating / 5) * 100;
  };

  const calculateOverallRating = (employee: EmployeePerformance) => {
    const productivity = calculateProductivity(employee.employeeId);
    const qualityScore = calculateQualityScore(employee.employeeId);

    // If no manual ratings exist, return 0
    if (productivity === 0 || qualityScore === 0) return 0;

    // Calculate average of all 4 metrics
    return Math.round(
      (employee.attendanceScore + employee.taskCompletionRate + productivity + qualityScore) / 4
    );
  };

  // Calculate overall score for Elite Performers (uses available metrics)
  const calculateEliteScore = (employee: EmployeePerformance) => {
    const productivity = calculateProductivity(employee.employeeId);
    const qualityScore = calculateQualityScore(employee.employeeId);

    // Always use attendance and task completion as base metrics
    const baseScore = (employee.attendanceScore || 0) + (employee.taskCompletionRate || 0);

    // If manual ratings exist, include them in the calculation
    if (productivity > 0 && qualityScore > 0) {
      return Math.round(
        (baseScore + productivity + qualityScore) / 4
      );
    }

    // Otherwise, use attendance and task completion only (weighted average)
    return Math.round(baseScore / 2);
  };

  // Calculate top 5 performers with enriched data
  const topPerformers = React.useMemo(() => {
    if (!employeePerformance || employeePerformance.length === 0) {
      // Fallback to executive summary top performers if general performance is empty
      const apiPerformers = executiveSummary?.topPerformers;
      if (apiPerformers && Array.isArray(apiPerformers)) {
        return apiPerformers
          .map((p: any) => ({
            employeeId: p.employeeId || p.id || '',
            name: p.name || '',
            department: p.department || '',
            role: p.role || '',
            taskCompletionScore: Math.round(p.taskCompletionScore || p.taskCompletionRate || 0),
            attendanceScore: Math.round(p.attendanceScore || 0),
            completedTasks: p.completedTasks || 0,
            taskEfficiency: p.taskEfficiency || Math.round(p.taskCompletionScore || p.taskCompletionRate || 0),
            score: Math.round(p.score || p.overallRating || 0),
          }))
          .filter(p => p.name && p.score > 0)
          .sort((a, b) => b.score - a.score)
          .slice(0, 5);
      }
      return [];
    }

    // Merge detailed performance (including local ratings) with executive summary data
    const enrichedPerformers = employeePerformance
      .map(emp => {
        // Find matching summary data for this employee to get task counts
        const summaryData = executiveSummary?.topPerformers?.find(
          (p: any) => (p.employeeId || p.id) === emp.employeeId
        );

        const productivity = calculateProductivity(emp.employeeId);
        const qualityScore = calculateQualityScore(emp.employeeId);
        const score = calculateEliteScore(emp);

        return {
          employeeId: emp.employeeId,
          name: emp.name,
          department: emp.department,
          role: emp.role,
          taskCompletionScore: Math.round(emp.taskCompletionRate || 0),
          attendanceScore: Math.round(emp.attendanceScore || 0),
          completedTasks: summaryData?.completedTasks || emp.completedTasks || 0,
          taskEfficiency: summaryData?.taskEfficiency || emp.taskEfficiency || Math.round(emp.taskCompletionRate || 0),
          score: score,
          productivity,
          qualityScore,
        };
      })
      .filter(p => p.name && p.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    return enrichedPerformers;
  }, [employeePerformance, employeeRatings, executiveSummary]);

  const filteredPerformance = employeePerformance;

  // Group employees by department - Filtering for Core Departments if applicable
  const employeesByDepartment = React.useMemo(() => {
    const grouped: Record<string, EmployeePerformance[]> = {};
    const ALL_EMPLOYEES_KEY = 'All Employees';
    grouped[ALL_EMPLOYEES_KEY] = [];

    // Check if we have any active Core Departments detected
    const hasCoreDepts = departments.length > 0 && departments.every(d =>
      CORE_DEPARTMENTS.some(core => core.toLowerCase() === d.toLowerCase())
    );

    filteredPerformance.forEach(emp => {
      const dept = emp.department || 'No Department';

      // If we are enforcing Core Departments, skip employees not in those departments
      if (hasCoreDepts) {
        const isCore = CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.toLowerCase());
        if (!isCore) return;
      }

      // Merge with executive summary data to ensure we have the latest task metrics
      // This matches the logic used in topPerformers to get accurate task counts
      const summaryData = executiveSummary?.topPerformers?.find(
        (p: any) => (p.employeeId || p.id) === emp.employeeId
      );

      const enrichedEmp = {
        ...emp,
        completedTasks: summaryData?.completedTasks || emp.completedTasks || 0,
        taskEfficiency: summaryData?.taskEfficiency || emp.taskEfficiency || Math.round(emp.taskCompletionRate || 0)
      };

      grouped[ALL_EMPLOYEES_KEY].push(enrichedEmp);
    });
    return grouped;
  }, [filteredPerformance, departments]);

  const toggleDepartment = (department: string) => {
    setExpandedDepartments(prev => {
      const newSet = new Set(prev);
      if (newSet.has(department)) {
        newSet.delete(department);
      } else {
        newSet.add(department);
      }
      return newSet;
    });
  };

  const expandAllDepartments = () => {
    setExpandedDepartments(new Set(Object.keys(employeesByDepartment)));
  };

  const collapseAllDepartments = () => {
    setExpandedDepartments(new Set());
  };

  const getPerformanceColor = (score: number) => {
    if (score >= 80) return 'text-green-600'; // Excellent
    if (score >= 60) return 'text-blue-600';  // Good
    if (score >= 40) return 'text-yellow-600'; // Average
    return 'text-red-600';                  // Poor
  };

  const getPerformanceBadge = (score: number) => {
    if (score >= 80) return { variant: 'default' as const, text: 'Excellent' };
    if (score >= 60) return { variant: 'secondary' as const, text: 'Good' };
    if (score >= 40) return { variant: 'outline' as const, text: 'Average' };
    return { variant: 'destructive' as const, text: 'Poor' };
  };

  const openExportDialog = (employee?: { id: string; name: string; employee_id?: string }) => {
    setExportEmployee(employee || null);
    setExportDialogOpen(true);
  };

  const handleQuickExport = async (format: 'csv' | 'pdf' = 'csv') => {
    try {
      // Generate full report with current filters using exact Gregorian calendar month bounds
      const selectedYearNum = parseInt(selectedYear, 10);
      const selectedMonth1Based = parseInt(selectedMonth, 10) + 1;
      const bounds = getCalendarMonthBoundsYMD(selectedYearNum, selectedMonth1Based);
      const startYMD = bounds?.startYMD || `${selectedYear}-${String(selectedMonth1Based).padStart(2, '0')}-01`;
      const endYMD = bounds?.endYMD || `${selectedYear}-${String(selectedMonth1Based).padStart(2, '0')}-28`;

      const params = new URLSearchParams({
        format: format,
        start_date: startYMD,
        end_date: endYMD,
      });

      const token = localStorage.getItem('token');
      const headers = {
        'Authorization': token ? (token.startsWith('Bearer ') ? token : `Bearer ${token}`) : '',
      };
      const response = await fetch(`${API_BASE_URL}/reports/export?${params}`, { headers });

      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error');
        console.error('Export failed:', response.status, errorText);
        throw new Error(`Export failed: ${response.status}`);
      }

      // Download the file
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;

      const monthName = formatCalendarYMD(startYMD, 'MMMM', String(selectedMonth1Based));
      const filename = `performance_report_${monthName}_${selectedYear}.${format}`;

      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);

      toast({
        title: 'Success',
        description: `Full report generated successfully as ${format.toUpperCase()}`,
      });
    } catch (error) {
      console.error('Export error:', error);
      toast({
        title: 'Error',
        description: 'Failed to generate report. Please try again.',
        variant: 'destructive',
      });
    }
  };

  return (
    <div className="w-full space-y-6">
      {!['admin', 'hr', 'manager', 'team_lead', 'employee'].includes(user?.role || '') && <V2Overlay fallbackPath="/dashboard" />}
      <div className="w-full space-y-6 pb-20">
        {/* Header Section - aligned with other modern pages */}
        <div className="relative overflow-hidden flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 p-6 sm:p-8 rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#000000] dark:border-[#000000] shadow-sm mt-1">
          <div className="absolute top-0 right-0 -mr-16 -mt-16 h-40 w-40 bg-blue-500/5 rounded-full blur-3xl" />
          <div className="absolute bottom-0 left-0 -ml-16 -mb-16 h-40 w-40 bg-indigo-500/5 rounded-full blur-3xl" />

          <div className="relative flex items-center gap-4 min-w-0">
            <div className="h-14 w-14 shrink-0 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-200/60 dark:shadow-none">
              <FileText className="h-7 w-7 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-[30px] font-bold tracking-tight text-black dark:text-white leading-tight">
                Performance Reports
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 flex items-center gap-2">
                <Calendar className="h-4 w-4 shrink-0 text-blue-500" />
                <span className="text-black dark:text-slate-200 font-medium">{formatInstantInIST(syncedNow, 'EEEE, dd MMM yyyy', '')}</span>
              </p>
            </div>
          </div>

          <div className="relative flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Month:</Label>
              <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                <SelectTrigger className="w-[140px] h-10 bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-sm text-black dark:text-white">
                  <Calendar className="h-4 w-4 mr-1.5 shrink-0 text-slate-400" />
                  <SelectValue placeholder="Month" />
                </SelectTrigger>
                <SelectContent>
                  {["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map((month, i) => (
                    <SelectItem key={i} value={i.toString()} className="text-sm">{month}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Year:</Label>
              <Popover open={yearOpen} onOpenChange={setYearOpen}>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    role="combobox"
                    aria-expanded={yearOpen}
                    className="w-[120px] justify-between h-10 text-sm bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700"
                  >
                    {selectedYear}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[120px] p-0">
                  <Command>
                    <CommandInput placeholder="Search..." className="h-9" />
                    <CommandList>
                      <CommandEmpty>No year found.</CommandEmpty>
                      <CommandGroup>
                        {/* Fixed height for scrollable dropdown */}
                        <div className="max-h-[200px] overflow-y-auto custom-scrollbar">
                          {Array.from({ length: 2040 - 2016 + 1 }, (_, i) => (2040 - i).toString()).map((year) => (
                            <CommandItem
                              key={year}
                              value={year}
                              onSelect={(currentValue) => {
                                setSelectedYear(currentValue);
                                setYearOpen(false);
                              }}
                            >
                              <Check
                                className={cn(
                                  "mr-2 h-4 w-4",
                                  selectedYear === year ? "opacity-100" : "opacity-0"
                                )}
                              />
                              {year}
                            </CommandItem>
                          ))}
                        </div>
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>

        {/* Tabs Navigation */}
        <Tabs value={selectedReportType} onValueChange={setSelectedReportType} className="space-y-4">
          <div className="flex justify-center w-full">
            <TabsList className="flex h-auto flex-wrap sm:flex-nowrap items-center gap-1.5 bg-white dark:bg-slate-900 p-1.5 rounded-[22px] w-full max-w-[830px] border-2 border-black dark:border-slate-700">
              <TabsTrigger
                value="performance"
                className="flex-1 min-w-[160px] h-9 font-semibold px-4 rounded-[16px] text-sm sm:text-[15px] text-[#000000] dark:text-slate-200 data-[state=active]:bg-[#2563EB] data-[state=active]:text-white data-[state=active]:shadow-sm transition-all"
              >
                <Users className="h-4 w-4 mr-2 shrink-0" />
                Employee Performance
              </TabsTrigger>
              <TabsTrigger
                value="department"
                className="flex-1 min-w-[160px] h-9 font-semibold px-4 rounded-[16px] text-sm sm:text-[15px] text-[#000000] dark:text-slate-200 data-[state=active]:bg-[#2563EB] data-[state=active]:text-white data-[state=active]:shadow-sm transition-all"
              >
                <PieChart className="h-4 w-4 mr-2 shrink-0" />
                Department Metrics
              </TabsTrigger>
              <TabsTrigger
                value="summary"
                className="flex-1 min-w-[160px] h-9 font-semibold px-4 rounded-[16px] text-sm sm:text-[15px] text-[#000000] dark:text-slate-200 data-[state=active]:bg-[#2563EB] data-[state=active]:text-white data-[state=active]:shadow-sm transition-all"
              >
                <BarChart3 className="h-4 w-4 mr-2 shrink-0" />
                Executive Summary
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="performance" className="mt-0 outline-none">
            <div className="bg-white dark:bg-slate-900 rounded-xl border-2 border-[#000000] dark:border-slate-700 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b-2 border-[#000000] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-bold tracking-tight text-black dark:text-white">Individual Performance</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">Comprehensive behavior and task analysis per team member</p>
                </div>
                <Button
                  onClick={() => openExportDialog()}
                  className="h-9 px-4 text-sm font-bold gap-1.5 bg-[#2563EB] hover:bg-[#1d4ed8] text-white border-2 border-black rounded-lg shadow-sm transition-colors shrink-0"
                >
                  <Download className="h-4 w-4 text-white" />
                  <span>Export</span>
                </Button>
              </div>

              <div className="p-4 sm:p-6 pb-10">
                {isLoading ? (
                  <div className="text-center py-12">
                    <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent mx-auto"></div>
                    <p className="mt-4 text-muted-foreground">Loading employee performance data...</p>
                  </div>
                ) : filteredPerformance.length === 0 ? (
                  <div className="text-center py-12">
                    <div className="mx-auto w-16 h-16 bg-slate-100 dark:bg-slate-700 rounded-full flex items-center justify-center mb-4">
                      <Users className="h-8 w-8 text-slate-400" />
                    </div>
                    <p className="text-lg font-medium text-slate-700 dark:text-slate-300">No employee data available</p>
                    <p className="text-sm text-muted-foreground mt-2">Try selecting a different month, year range, or department.</p>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Expand/Collapse All Buttons */}
                    <div className="flex flex-wrap justify-end gap-2 mb-4">
                      <Button
                        variant="ghost"
                        onClick={expandAllDepartments}
                        className="h-8 px-3.5 text-xs font-bold uppercase tracking-wider rounded-lg bg-[#0510ee] text-[#ffffff] hover:bg-[#217ef8] hover:text-white transition-colors duration-200"
                      >
                        Expand All
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={collapseAllDepartments}
                        className="h-8 px-3.5 text-xs font-bold uppercase tracking-wider rounded-lg bg-[#0510ee] text-[#ffffff] hover:bg-[#217ef8] hover:text-white transition-colors duration-200"
                      >
                        Collapse All
                      </Button>
                    </div>

                    {/* Department Groups */}
                    <div className="space-y-3">
                      {Object.entries(employeesByDepartment).map(([department, employees]) => {
                        const isExpanded = expandedDepartments.has(department);
                        const deptAvgScore = Math.round(
                          employees.reduce((sum, emp) => sum + calculateOverallRating(emp), 0) / employees.length
                        );

                        const paginatedEmployees = employees.slice(
                          (perfPage - 1) * ITEMS_PER_PAGE_PERF,
                          perfPage * ITEMS_PER_PAGE_PERF
                        );
                        const totalPerfPages = Math.ceil(employees.length / ITEMS_PER_PAGE_PERF);

                        return (
                          <div key={department} className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden transition-all min-w-0">
                            {/* Department Header - Clickable */}
                            <button
                              onClick={() => toggleDepartment(department)}
                              className="w-full flex items-center justify-between gap-3 px-4 py-3 bg-slate-50/50 dark:bg-slate-800/30 hover:bg-slate-100/50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="p-1.5 bg-blue-50 dark:bg-blue-900/30 rounded-md shrink-0">
                                  <Users className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                </div>
                                <div className="text-left min-w-0">
                                  <h3 className="text-base font-bold text-black dark:text-white truncate">{department}</h3>
                                  <p className="text-sm text-slate-600 dark:text-slate-400">
                                    {employees.length} {employees.length === 1 ? 'member' : 'members'} • Performance Avg {deptAvgScore}%
                                  </p>
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <Badge className={`h-6 text-xs uppercase font-bold tracking-tighter ${getPerformanceBadge(deptAvgScore).variant === 'default' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : getPerformanceBadge(deptAvgScore).variant === 'secondary' ? 'bg-amber-500/10 text-amber-600 border-amber-500/20' : 'bg-red-500/10 text-red-600 border-red-500/20'} border`}>
                                  {getPerformanceBadge(deptAvgScore).text}
                                </Badge>
                                <div className={`transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`}>
                                  <svg className="w-3.5 h-3.5 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                  </svg>
                                </div>
                              </div>
                            </button>

                            {/* Employee List - Collapsible */}
                            {isExpanded && (
                              <div className="p-3 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 space-y-3">
                                {paginatedEmployees.map((employee) => {
                                  const productivity = calculateProductivity(employee.employeeId);
                                  const qualityScore = calculateQualityScore(employee.employeeId);
                                  const overallRating = calculateOverallRating(employee);
                                  const badge = getPerformanceBadge(overallRating);
                                  const rating = getEmployeeRating(employee.employeeId);
                                  const hasRating = !!rating;

                                  return (
                                    <div
                                      key={employee.id}
                                      className="group bg-white dark:bg-slate-900/50 rounded-lg border border-slate-200/80 dark:border-slate-800 p-3 sm:p-4 hover:border-blue-200 dark:hover:border-blue-800 transition-all hover:shadow-sm min-w-0 overflow-hidden"
                                    >
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                          <div className="w-9 h-9 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-300 font-bold text-xs ring-2 ring-white dark:ring-slate-800 shadow-sm">
                                            {employee.name.charAt(0)}
                                          </div>
                                          <div className="min-w-0">
                                            <h3 className="font-bold text-lg sm:text-xl tracking-tight text-slate-800 dark:text-white leading-tight truncate">{employee.name}</h3>
                                            <p className="text-sm font-medium text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                              ID: {employee.employeeId} • {employee.role}
                                            </p>
                                          </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 self-end sm:self-auto shrink-0 flex-wrap">
                                          <Badge
                                            variant={badge.variant}
                                            className={`h-6 text-xs uppercase font-bold tracking-tighter ${badge.variant === 'default' ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20' : badge.variant === 'secondary' ? 'bg-amber-500/10 text-amber-600 border-amber-500/20' : 'bg-red-500/10 text-red-600 border-red-500/20'} border shadow-none`}
                                          >
                                            {badge.text}
                                          </Badge>
                                          <Button
                                            variant="ghost"
                                            onClick={() => openRatingDialog(employee)}
                                            className="h-8 px-3 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20"
                                          >
                                            <Edit className="h-4 w-4 mr-1.5" />
                                            {hasRating ? 'Update' : 'Rate'}
                                          </Button>
                                          <Button
                                            variant="ghost"
                                            onClick={() => openExportDialog({ id: employee.id, name: employee.name, employee_id: employee.employeeId })}
                                            className="h-8 px-3 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                                          >
                                            <Download className="h-4 w-4 mr-1.5" />
                                            Export
                                          </Button>
                                        </div>
                                      </div>
                                      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5">
                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Clock className="h-4 w-4 shrink-0 text-blue-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Attendance</p>
                                          </div>
                                          <div>
                                            <div className="flex items-baseline gap-1">
                                              <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                                {employee.attendanceScore}
                                              </span>
                                              <span className="text-xs text-slate-400 font-medium">%</span>
                                            </div>
                                            <Progress value={employee.attendanceScore} className="h-1 mt-2 bg-slate-200 dark:bg-slate-700" />
                                          </div>
                                        </div>

                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Target className="h-4 w-4 shrink-0 text-emerald-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Tasks %</p>
                                          </div>
                                          <div>
                                            <div className="flex items-baseline gap-1">
                                              <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                                {employee.taskCompletionRate}
                                              </span>
                                              <span className="text-xs text-slate-400 font-medium">%</span>
                                            </div>
                                            <Progress value={employee.taskCompletionRate} className="h-1 mt-2 bg-slate-200 dark:bg-slate-700" />
                                          </div>
                                        </div>

                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Check className="h-4 w-4 shrink-0 text-orange-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Tasks</p>
                                          </div>
                                          <div className="flex items-baseline gap-1 pb-2">
                                            <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                              {employee.completedTasks || 0}
                                            </span>
                                            <span className="text-xs text-slate-400 font-medium">/ {employee.totalTasks || 0}</span>
                                          </div>
                                        </div>

                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Calendar className="h-4 w-4 shrink-0 text-indigo-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Days</p>
                                          </div>
                                          <div className="flex items-baseline gap-1 pb-2">
                                            <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                              {employee.attendanceDays || 0}
                                            </span>
                                            <span className="text-xs text-slate-400 font-medium">/ {employee.workingDays || 0}</span>
                                          </div>
                                        </div>

                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Activity className="h-4 w-4 shrink-0 text-purple-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Productivity</p>
                                          </div>
                                          {hasRating ? (
                                            <div>
                                              <div className="flex items-baseline gap-1">
                                                <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                                  {Math.round(productivity)}
                                                </span>
                                                <span className="text-xs text-slate-400 font-medium">%</span>
                                              </div>
                                              <div className="flex gap-0.5 mt-1.5">
                                                {[1, 2, 3, 4, 5].map((star) => (
                                                  <Star
                                                    key={star}
                                                    className={`h-2.5 w-2.5 ${star <= rating.productivityRating
                                                      ? 'fill-amber-400 text-amber-400'
                                                      : 'text-slate-200 dark:text-slate-700'
                                                      }`}
                                                  />
                                                ))}
                                              </div>
                                            </div>
                                          ) : (
                                            <p className="text-xs text-slate-400 pb-2">N/A</p>
                                          )}
                                        </div>

                                        <div className="bg-slate-50/70 dark:bg-slate-800/30 rounded-lg p-3 border border-slate-100 dark:border-slate-800/60 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <Award className="h-4 w-4 shrink-0 text-pink-500" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">Quality</p>
                                          </div>
                                          {hasRating ? (
                                            <div>
                                              <div className="flex items-baseline gap-1">
                                                <span className="text-2xl font-bold text-black dark:text-white leading-none">
                                                  {Math.round(qualityScore)}
                                                </span>
                                                <span className="text-xs text-slate-400 font-medium">%</span>
                                              </div>
                                              <div className="flex gap-0.5 mt-1.5">
                                                {[1, 2, 3, 4, 5].map((star) => (
                                                  <Star
                                                    key={star}
                                                    className={`h-2.5 w-2.5 ${star <= rating.qualityRating
                                                      ? 'fill-amber-400 text-amber-400'
                                                      : 'text-slate-200 dark:text-slate-700'
                                                      }`}
                                                  />
                                                ))}
                                              </div>
                                            </div>
                                          ) : (
                                            <p className="text-xs text-slate-400 pb-2">N/A</p>
                                          )}
                                        </div>

                                        <div className="bg-blue-600 rounded-lg p-3 shadow-sm col-span-2 md:col-span-4 lg:col-span-1 flex flex-col justify-between min-w-0">
                                          <div className="flex items-center gap-1.5 mb-2 min-w-0">
                                            <BarChart3 className="h-4 w-4 shrink-0 text-white/90" />
                                            <p className="text-[11px] font-bold uppercase tracking-wider text-white/95 truncate">Score</p>
                                          </div>
                                          <div>
                                            <div className="flex items-baseline gap-1">
                                              <span className="text-2xl font-bold text-white leading-none">
                                                {overallRating > 0 ? overallRating : '-'}
                                              </span>
                                              <span className="text-xs text-white/80 font-semibold">%</span>
                                            </div>
                                            <Progress value={overallRating} className="h-1 mt-2 bg-white/25 [&>div]:bg-white" />
                                          </div>
                                        </div>
                                      </div>
                                      {hasRating && (
                                        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3">
                                          <div className="bg-indigo-50/30 dark:bg-indigo-900/10 rounded-xl p-3 border border-indigo-100/50 dark:border-indigo-900/30 min-w-0 overflow-hidden">
                                            <p className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                                              <Activity className="h-3.5 w-3.5 shrink-0" />
                                              <span>Productivity Feedback</span>
                                            </p>
                                            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed italic whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0">{rating.productivityDescription}</p>
                                          </div>
                                          <div className="bg-amber-50/30 dark:bg-amber-900/10 rounded-xl p-3 border border-amber-100/50 dark:border-amber-900/30 min-w-0 overflow-hidden">
                                            <p className="text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-widest mb-1.5 flex items-center gap-1.5">
                                              <Award className="h-3.5 w-3.5 shrink-0" />
                                              <span>Quality Assessment</span>
                                            </p>
                                            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed italic whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0">{rating.qualityDescription}</p>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}

                                {totalPerfPages > 1 && (
                                  <div className="flex items-center justify-center gap-2 mt-6 py-4 border-t border-slate-100 dark:border-slate-800">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setPerfPage(p => Math.max(1, p - 1))}
                                      disabled={perfPage === 1}
                                      className="h-8 w-8 p-0"
                                    >
                                      <ChevronLeft className="h-4 w-4" />
                                    </Button>
                                    <div className="flex items-center gap-1">
                                      {Array.from({ length: totalPerfPages }, (_, i) => i + 1).map((p) => (
                                        <Button
                                          key={p}
                                          variant={perfPage === p ? "default" : "ghost"}
                                          size="sm"
                                          onClick={() => setPerfPage(p)}
                                          className={`h-8 w-8 p-0 ${perfPage === p ? 'bg-blue-600 text-white' : ''}`}
                                        >
                                          {p}
                                        </Button>
                                      ))}
                                    </div>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setPerfPage(p => Math.min(totalPerfPages, p + 1))}
                                      disabled={perfPage === totalPerfPages}
                                      className="h-8 w-8 p-0"
                                    >
                                      <ChevronRight className="h-4 w-4" />
                                    </Button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="department" className="mt-0 outline-none">
            <div className="bg-white dark:bg-slate-900 rounded-xl border-2 border-[#000000] dark:border-slate-700 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b-2 border-[#000000] dark:border-slate-700 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-bold tracking-tight text-black dark:text-white">Department Overview</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">Comparative analytics and cross-department efficiency metrics</p>
                </div>
                <Button
                  onClick={() => openExportDialog()}
                  className="h-9 px-4 text-sm font-bold gap-1.5 bg-[#2563EB] hover:bg-[#1d4ed8] text-white border-2 border-black rounded-lg shadow-sm transition-colors shrink-0"
                >
                  <Download className="h-4 w-4 text-white" />
                  <span>Export</span>
                </Button>
              </div>
              <div className="p-4 pb-10">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {departmentMetrics
                    .filter((dept) => {
                      // Filter for Core Departments (case-insensitive)
                      return CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.department.toLowerCase());
                    })
                    .slice((deptPage - 1) * ITEMS_PER_PAGE_DEPT, deptPage * ITEMS_PER_PAGE_DEPT)
                    .map((dept) => {
                      const badge = getPerformanceBadge(dept.performanceScore);
                      const deptTheme = getDepartmentCardTheme(dept.department);
                      return (
                        <div
                          key={dept.department}
                          className={cn(
                            "rounded-xl p-5 transition-all duration-300 shadow-sm hover:shadow-md min-w-0 overflow-hidden",
                            deptTheme.cardBorder,
                            deptTheme.cardBg
                          )}
                        >
                          <div className="flex items-center justify-between gap-2 mb-4 min-w-0">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={cn("p-2.5 rounded-xl shadow-2xs shrink-0", deptTheme.iconBg)}>
                                <Users className={cn("h-5 w-5", deptTheme.iconColor)} />
                              </div>
                              <h3 className="text-base font-bold text-black dark:text-white truncate tracking-tight">{dept.department}</h3>
                            </div>
                            <span
                              className={cn(
                                "px-2.5 py-0.5 text-xs uppercase font-extrabold tracking-wider rounded-full border shadow-2xs shrink-0",
                                dept.performanceScore >= 80 ? "bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800" :
                                dept.performanceScore >= 60 ? "bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800" :
                                dept.performanceScore >= 40 ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800" :
                                "bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
                              )}
                            >
                              {badge.text}
                            </span>
                          </div>

                          <div className="space-y-3">
                            <div className={cn(
                              "flex justify-between items-center px-3.5 py-2.5 rounded-lg border shadow-xs bg-white/90 dark:bg-slate-900/90",
                              deptTheme.memberBoxBorder
                            )}>
                              <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="font-bold flex items-center gap-2">
                                <Users className={cn("h-4 w-4", deptTheme.iconColor)} />
                                Department Members
                              </span>
                              <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "15px", fontWeight: "bold" }}>{dept.totalEmployees}</span>
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="p-2.5 bg-purple-50/80 dark:bg-purple-950/30 rounded-lg border border-purple-200/70 dark:border-purple-800/40 shadow-2xs">
                                <p style={{ color: "#000000", fontSize: "11px" }} className="uppercase font-black tracking-widest mb-1 opacity-75">Productivity</p>
                                <p style={{ color: "#000000", fontSize: "22px", fontWeight: "bold" }}>
                                  {dept.avgProductivity}%
                                </p>
                              </div>
                              <div className="p-2.5 bg-blue-50/80 dark:bg-blue-950/30 rounded-lg border border-blue-200/70 dark:border-blue-800/40 shadow-2xs">
                                <p style={{ color: "#000000", fontSize: "11px" }} className="uppercase font-black tracking-widest mb-1 opacity-75">Attendance</p>
                                <p style={{ color: "#000000", fontSize: "22px", fontWeight: "bold" }}>
                                  {dept.avgAttendance}%
                                </p>
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2.5">
                              <div className="p-2.5 bg-emerald-50/80 dark:bg-emerald-950/30 rounded-lg border border-emerald-200/70 dark:border-emerald-800/40 shadow-2xs">
                                <p style={{ color: "#000000", fontSize: "11px" }} className="uppercase font-black tracking-widest mb-1 opacity-75">Completed</p>
                                <p style={{ color: "#000000", fontSize: "22px", fontWeight: "bold" }}>{dept.tasksCompleted}</p>
                              </div>
                              <div className="p-2.5 bg-amber-50/80 dark:bg-amber-950/30 rounded-lg border border-amber-200/70 dark:border-amber-800/40 shadow-2xs">
                                <p style={{ color: "#000000", fontSize: "11px" }} className="uppercase font-black tracking-widest mb-1 opacity-75">Pending</p>
                                <p style={{ color: "#000000", fontSize: "22px", fontWeight: "bold" }}>{dept.tasksPending}</p>
                              </div>
                            </div>

                            <div className="pt-2">
                              <div className="flex justify-between items-center mb-1.5">
                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "13px" }} className="font-black uppercase tracking-widest">Efficiency Score</span>
                                <span style={{ color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                  {dept.performanceScore}%
                                </span>
                              </div>
                              <div className="w-full bg-slate-200/80 dark:bg-slate-700/80 h-2 rounded-full overflow-hidden">
                                <div
                                  className={cn("h-full rounded-full transition-all duration-500", deptTheme.progressFill)}
                                  style={{ width: `${Math.min(100, Math.max(0, dept.performanceScore))}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
                {Math.ceil(departmentMetrics.filter(dept => CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.department.toLowerCase())).length / ITEMS_PER_PAGE_DEPT) > 1 && (
                  <div className="flex items-center justify-center gap-2 mt-8 py-4 border-t border-slate-100 dark:border-slate-800">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDeptPage(p => Math.max(1, p - 1))}
                      disabled={deptPage === 1}
                      className="h-8 w-8 p-0"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <div className="flex items-center gap-1">
                      {Array.from({ length: Math.ceil(departmentMetrics.filter(dept => CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.department.toLowerCase())).length / ITEMS_PER_PAGE_DEPT) }, (_, i) => i + 1).map((p) => (
                        <Button
                          key={p}
                          variant={deptPage === p ? "default" : "ghost"}
                          size="sm"
                          onClick={() => setDeptPage(p)}
                          className={`h-8 w-8 p-0 ${deptPage === p ? 'bg-blue-600 text-white' : ''}`}
                        >
                          {p}
                        </Button>
                      ))}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDeptPage(p => Math.min(Math.ceil(departmentMetrics.filter(dept => CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.department.toLowerCase())).length / ITEMS_PER_PAGE_DEPT), p + 1))}
                      disabled={deptPage === Math.ceil(departmentMetrics.filter(dept => CORE_DEPARTMENTS.some(core => core.toLowerCase() === dept.department.toLowerCase())).length / ITEMS_PER_PAGE_DEPT)}
                      className="h-8 w-8 p-0"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          <TabsContent value="summary" className="mt-0 outline-none">
            {isLoading ? (
              <div className="text-center py-12">
                <div className="animate-spin rounded-full h-8 w-8 border-4 border-emerald-500 border-t-transparent mx-auto"></div>
                <p className="mt-4 text-xs text-slate-500">Loading summary...</p>
              </div>
            ) : (
              <div className="space-y-8 pb-10">
                {/* Quick Stats */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <SummaryCard
                    title="Avg Performance"
                    value={`${executiveSummary?.avgPerformance || 0}%`}
                    icon={Activity}
                    iconColor="text-blue-600"
                    iconBg="bg-blue-50"
                  />
                  <SummaryCard
                    title="Tasks Done"
                    value={executiveSummary?.totalTasksCompleted || 0}
                    icon={Target}
                    iconColor="text-purple-600"
                    iconBg="bg-purple-50"
                  />
                  <SummaryCard
                    title="Top Dept"
                    value={executiveSummary?.bestDepartment?.name || 'N/A'}
                    icon={Award}
                    iconColor="text-amber-600"
                    iconBg="bg-amber-50"
                  />
                  <SummaryCard
                    title="Analyzed"
                    value={executiveSummary?.totalEmployeesAnalyzed || 0}
                    icon={Users}
                    iconColor="text-emerald-600"
                    iconBg="bg-emerald-50"
                  />
                </div>

                {/* Top 5 Performers */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-emerald-50 dark:bg-emerald-900/30 rounded-lg">
                        <TrendingUp className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <h2 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }} className="tracking-tight">Elite Performers</h2>
                    </div>
                    <Badge variant="outline" className="h-6 text-xs border-emerald-200 text-emerald-600 dark:text-emerald-400 font-bold uppercase tracking-tighter">Verified Metrics</Badge>
                  </div>
                  <div className="p-4 space-y-3">
                    {topPerformers && topPerformers.length > 0 ? (
                      topPerformers.map((performer: any, index: number) => {
                        const rankColors = [
                          'bg-amber-400 text-white',
                          'bg-slate-300 text-white',
                          'bg-orange-400 text-white',
                          'bg-blue-400 text-white',
                          'bg-purple-400 text-white'
                        ];
                        const rankIcons = ['🥇', '🥈', '🥉', '4', '5'];

                        return (
                          <div
                            key={performer.employeeId}
                            className="flex flex-col md:flex-row items-start md:items-center justify-between p-4 rounded-lg border border-slate-100 dark:border-slate-800 hover:border-emerald-200 dark:hover:border-emerald-900/50 transition-all bg-white dark:bg-slate-900/50"
                          >
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              <div className={`w-10 h-10 rounded-full ${rankColors[index]} flex items-center justify-center text-sm font-bold shadow-sm flex-shrink-0`}>
                                {rankIcons[index]}
                              </div>
                              <div className="flex-1 min-w-0">
                                <h3 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} className="truncate">{performer.name}</h3>
                                <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="truncate">{performer.department} • {performer.role}</p>
                              </div>
                            </div>

                            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-4 md:gap-6 mt-3 md:mt-0 w-full md:w-auto">
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 flex-1">
                                <div className="text-center">
                                  <p className="text-xs font-bold uppercase tracking-tighter mb-1 text-black dark:text-slate-200">TASKS</p>
                                  <p className="text-2xl font-bold text-black dark:text-white">{performer.taskCompletionScore || 0}%</p>
                                </div>
                                <div className="text-center md:border-l md:border-slate-200 md:dark:border-slate-800 md:pl-4">
                                  <p className="text-xs font-bold uppercase tracking-tighter mb-1 text-black dark:text-slate-200">ATTENDANCE</p>
                                  <p className="text-2xl font-bold text-black dark:text-white">{performer.attendanceScore || 0}%</p>
                                </div>
                                <div className="text-center md:border-l md:border-slate-200 md:dark:border-slate-800 md:pl-4">
                                  <p className="text-xs font-bold uppercase tracking-tighter mb-1 text-black dark:text-slate-200">DONE</p>
                                  <p className="text-2xl font-bold text-black dark:text-white">{performer.completedTasks || 0}</p>
                                </div>
                                <div className="text-center md:border-l md:border-slate-200 md:dark:border-slate-800 md:pl-4">
                                  <p className="text-xs font-bold uppercase tracking-tighter mb-1 text-black dark:text-slate-200">EFFECTIVITY</p>
                                  <p className="text-2xl font-bold text-black dark:text-white">{performer.taskEfficiency || 0}</p>
                                </div>
                              </div>
                              <div className="pt-3 md:pt-0 border-t md:border-t-0 md:border-l border-slate-200 dark:border-slate-800 md:pl-6 flex flex-col items-center justify-center min-w-[90px]">
                                <p className="text-xs font-bold uppercase tracking-widest mb-1.5 text-black dark:text-slate-200">RATING</p>
                                <p className="text-2xl font-bold text-black dark:text-white leading-none">{performer.score || 0}</p>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="text-center py-8">
                        <TrendingUp className="h-8 w-8 text-slate-200 dark:text-slate-700 mx-auto mb-2" />
                        <p className="text-xs text-slate-400 dark:text-slate-500">No performer data available</p>
                        <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">Ensure employees have performance data for the selected period</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Insights & Actions */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {executiveSummary && (
                    <>
                      <div className="bg-blue-50/50 dark:bg-blue-900/10 p-5 rounded-2xl border border-blue-100 dark:border-blue-900/30 min-w-0 overflow-hidden">
                        <div className="flex items-center gap-2.5 mb-4">
                          <BarChart3 className="h-5 w-5 shrink-0 text-blue-600" />
                          <h3 className="text-base font-bold tracking-tight text-black dark:text-white">Key Findings</h3>
                        </div>
                        <ul className="space-y-3">
                          {executiveSummary.keyFindings?.slice(0, 3).map((finding: string, i: number) => (
                            <li key={i} className="flex gap-2.5 leading-relaxed text-sm text-black dark:text-slate-200 min-w-0">
                              <span className="text-blue-500 font-black shrink-0">·</span>
                              <span className="break-words [overflow-wrap:anywhere] min-w-0">{finding}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="bg-purple-50/50 dark:bg-purple-900/10 p-5 rounded-2xl border border-purple-100 dark:border-purple-900/30 min-w-0 overflow-hidden">
                        <div className="flex items-center gap-2.5 mb-4">
                          <Target className="h-5 w-5 shrink-0 text-purple-600" />
                          <h3 className="text-base font-bold tracking-tight text-black dark:text-white">Recommendations</h3>
                        </div>
                        <ul className="space-y-3">
                          {executiveSummary.recommendations?.slice(0, 3).map((rec: string, i: number) => (
                            <li key={i} className="flex gap-2.5 leading-relaxed text-sm text-black dark:text-slate-200 min-w-0">
                              <span className="text-purple-500 font-black shrink-0">·</span>
                              <span className="break-words [overflow-wrap:anywhere] min-w-0">{rec}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="bg-emerald-50/50 dark:bg-emerald-900/10 p-5 rounded-2xl border border-emerald-100 dark:border-emerald-900/30 min-w-0 overflow-hidden">
                        <div className="flex items-center gap-2.5 mb-4">
                          <FileText className="h-5 w-5 shrink-0 text-emerald-600" />
                          <h3 className="text-base font-bold tracking-tight text-black dark:text-white">Action Items</h3>
                        </div>
                        <ul className="space-y-3">
                          {executiveSummary.actionItems?.slice(0, 3).map((item: string, i: number) => (
                            <li key={i} className="flex gap-2.5 leading-relaxed text-sm text-black dark:text-slate-200 min-w-0">
                              <span className="text-emerald-500 font-black shrink-0">·</span>
                              <span className="break-words [overflow-wrap:anywhere] min-w-0">{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </>
                  )}
                </div>

              </div>
            )}
          </TabsContent>
        </Tabs>

        {selectedEmployee && (
          <RatingDialog
            key={selectedEmployee.employeeId}
            open={ratingDialogOpen}
            onOpenChange={setRatingDialogOpen}
            employeeId={selectedEmployee.employeeId}
            employeeName={selectedEmployee.name}
            onSave={handleSaveRating}
            currentRatings={getEmployeeRating(selectedEmployee.employeeId)}
          />
        )}

        <ExportDialog
          open={exportDialogOpen}
          onOpenChange={setExportDialogOpen}
          selectedEmployee={exportEmployee}
        />
      </div>
    </div>
  );
}
