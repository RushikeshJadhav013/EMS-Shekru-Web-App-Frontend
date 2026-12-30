import { Suspense, lazy } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { LanguageProvider } from "@/contexts/LanguageContext";
import { NotificationProvider } from "@/contexts/NotificationContext";
import { ChatProvider } from "@/contexts/ChatContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { LeaveBalanceProvider } from "@/contexts/LeaveBalanceContext";
import { HolidayProvider } from "@/contexts/HolidayContext";
import ProtectedRoute from "@/components/ProtectedRoute";
import MainLayout from "@/components/layout/MainLayout";
import RouteRestorer from "@/components/RouteRestorer";
import { WFHProvider } from "@/contexts/WFHContext";
import { DesktopNotificationBridge } from "@/components/notifications/DesktopNotificationBridge";
import { CallProvider } from "@/contexts/CallContext";
import { CallModalHost } from "@/components/chat/calling/CallModalHost";
import { useServerTimeSyncLifecycle } from "@/hooks/useServerTime";

const LandingPage = lazy(() => import("@/pages/LandingPage"));
const Login = lazy(() => import("@/pages/Login"));
const Chat = lazy(() => import("@/pages/attendance/chat/Chat"));
const AdminDashboard = lazy(() => import("@/pages/admin/AdminDashboard"));
const HRDashboard = lazy(() => import("@/pages/hr/HRDashboard"));
const ManagerDashboard = lazy(() => import("@/pages/manager/ManagerDashboard"));
const TeamLeadDashboard = lazy(() => import("@/pages/team_lead/TeamLeadDashboard"));
const EmployeeDashboard = lazy(() => import("@/pages/employee/EmployeeDashboard"));
const NotFound = lazy(() => import("./pages/NotFound"));
const AttendanceWithToggle = lazy(() => import("@/pages/attendance/AttendanceWithToggle"));
const AttendanceManager = lazy(() => import("@/pages/attendance/AttendanceManager"));
const TaskManagement = lazy(() => import("@/pages/tasks/TaskManagement"));
const EmployeeManagement = lazy(() => import("@/pages/employees/EmployeeManagement"));
const BranchManagement = lazy(() => import("@/pages/departments/DepartmentManagement"));
const Reports = lazy(() => import("@/pages/reports/Reports"));
const LeaveManagement = lazy(() => import("@/pages/leaves/LeaveManagement"));
const HiringManagement = lazy(() => import("@/pages/hiring/HiringManagement"));
const TeamManagement = lazy(() => import("@/pages/teams/TeamManagement"));
const ShiftScheduleManagement = lazy(() => import("@/pages/shifts/ShiftScheduleManagement"));
const TeamShifts = lazy(() => import("@/pages/shifts/TeamShifts"));
const AccessControl = lazy(() => import("@/pages/access/AccessControl"));
const Profile = lazy(() => import("@/pages/profile/Profile"));
const SettingsPage = lazy(() => import("@/pages/settings/SettingsPage"));
const ContactSupport = lazy(() => import("@/pages/ContactSupport"));
const WFHRequests = lazy(() => import("@/pages/wfh/WFHRequests"));
const SalaryDashboard = lazy(() => import("@/pages/salary/SalaryDashboard"));
const AddEditSalary = lazy(() => import("@/pages/salary/AddEditSalary"));
const SalaryDetails = lazy(() => import("@/pages/salary/SalaryDetails"));
const AddIncrement = lazy(() => import("@/pages/salary/AddIncrement"));
const ProjectManagement = lazy(() => import("@/pages/projects/ProjectManagement"));
const MeetingsPage = lazy(() => import("@/pages/meetings/MeetingsPage"));
const ExpensesPage = lazy(() => import("@/pages/expenses/ExpensesPage"));
const AddExpensePage = lazy(() => import("@/pages/expenses/AddExpensePage"));
const EmployeeExpensesPage = lazy(() => import("@/pages/expenses/EmployeeExpensesPage"));

const PageFallback = () => (
  <div className="min-h-screen flex items-center justify-center">
    <div className="h-12 w-12 rounded-full border-4 border-primary border-t-transparent animate-spin" />
  </div>
);

const queryClient = new QueryClient();

const ServerTimeLifecycle = () => {
  useServerTimeSyncLifecycle();
  return null;
};

const App = () => {
  console.log("App: rendering starting");
  return (
    <QueryClientProvider client={queryClient}>
      <ServerTimeLifecycle />
      <TooltipProvider>
        <BrowserRouter>
          <ThemeProvider>
            <LanguageProvider>
              <AuthProvider>
                <WFHProvider>
                  <RouteRestorer>
                    <LeaveBalanceProvider>
                      <HolidayProvider>
                        <NotificationProvider>
                          <DesktopNotificationBridge />
                          <ChatProvider>
                            <CallProvider>
                              <CallModalHost />
                              <Toaster />
                              <Sonner />
                              <Suspense fallback={<PageFallback />}>
                            <Routes>
                              {/* Public Routes */}
                              <Route path="/" element={<LandingPage />} />
                              <Route path="/login" element={<Login />} />
                              <Route path="/contact-support" element={<ContactSupport />} />

                              {/* Protected Routes */}
                              <Route path="/:companySlug?" element={
                                <ProtectedRoute>
                                  <MainLayout />
                                </ProtectedRoute>
                              }>
                                {/* Salary Management Routes */}
                                <Route path="salary" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr', 'employee', 'manager', 'team_lead']}>
                                    <SalaryDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="salary/add" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr']}>
                                    <AddEditSalary />
                                  </ProtectedRoute>
                                } />
                                <Route path="salary/employee/:id" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr', 'employee', 'manager', 'team_lead']}>
                                    <SalaryDetails />
                                  </ProtectedRoute>
                                } />
                                <Route path="salary/increment/add" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr']}>
                                    <AddIncrement />
                                  </ProtectedRoute>
                                } />

                                {/* Universal Routes */}
                                <Route path="profile" element={
                                  <ProtectedRoute>
                                    <Profile />
                                  </ProtectedRoute>
                                } />
                                <Route path="settings" element={
                                  <ProtectedRoute>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />

                                {/* Meetings Route - Universal */}
                                <Route path="meetings" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr', 'employee', 'manager', 'team_lead']}>
                                    <MeetingsPage />
                                  </ProtectedRoute>
                                } />

                                {/* Expenses Routes */}
                                <Route path="expenses" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <ExpensesPage />
                                  </ProtectedRoute>
                                } />
                                <Route path="expenses/new" element={
                                  <ProtectedRoute allowedRoles={['admin', 'hr', 'manager', 'team_lead', 'teamlead', 'employee', 'staff']}>
                                    <AddExpensePage />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/expenses" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <EmployeeExpensesPage />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/expenses" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <EmployeeExpensesPage />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/expenses" element={
                                  <ProtectedRoute allowedRoles={['team_lead', 'teamlead']}>
                                    <EmployeeExpensesPage />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/expenses" element={
                                  <ProtectedRoute allowedRoles={['employee', 'staff']}>
                                    <EmployeeExpensesPage />
                                  </ProtectedRoute>
                                } />

                                {/* Admin Routes */}
                                <Route path="admin" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <AdminDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/chat" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/chat/:chatId" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/attendance" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <AttendanceManager />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/tasks" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <TaskManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="admin/employees" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <EmployeeManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/employees/new/" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <EmployeeManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/branches" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <BranchManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/reports" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <Reports />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/access" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <AccessControl />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/leaves" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <LeaveManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/wfh" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <WFHRequests />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/hiring" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <HiringManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/projects" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <ProjectManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="admin/settings" element={
                                  <ProtectedRoute allowedRoles={['admin']}>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />



                                {/* HR Routes */}
                                <Route path="hr" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <HRDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/chat" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/chat/:chatId" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/attendance" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <AttendanceWithToggle />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/tasks" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <TaskManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="hr/leaves" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <LeaveManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/wfh" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <WFHRequests />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/employees" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <EmployeeManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/employees/new/" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <EmployeeManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/branches" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <BranchManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/reports" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <Reports />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/hiring" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <HiringManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/projects" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <ProjectManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="hr/settings" element={
                                  <ProtectedRoute allowedRoles={['hr']}>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />



                                {/* Manager Routes */}
                                <Route path="manager" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <ManagerDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/chat" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/chat/:chatId" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/team" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <TeamManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/teams" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <TeamManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="manager/shift-schedule" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <ShiftScheduleManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/attendance" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <AttendanceWithToggle />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/tasks" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <TaskManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="manager/leaves" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <LeaveManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/wfh" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <WFHRequests />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/projects" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <ProjectManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="manager/settings" element={
                                  <ProtectedRoute allowedRoles={['manager']}>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />


                                {/* Team Lead Routes */}
                                <Route path="team_lead" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <TeamLeadDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/chat" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/chat/:chatId" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/attendance" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <AttendanceWithToggle />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/tasks" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <TaskManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="team_lead/leaves" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <LeaveManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/wfh" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <WFHRequests />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/team" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <TeamShifts />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/teams" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <TeamManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/projects" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <ProjectManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="team_lead/settings" element={
                                  <ProtectedRoute allowedRoles={['team_lead']}>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />


                                {/* Employee Routes */}
                                <Route path="employee" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <EmployeeDashboard />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/chat" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/chat/:chatId" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <Chat />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/attendance" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <AttendanceWithToggle />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/tasks" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <TaskManagement />
                                  </ProtectedRoute>
                                } />

                                <Route path="employee/team" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <TeamShifts />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/leaves" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <LeaveManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/wfh" element={
                                  <ProtectedRoute allowedRoles={['employee', 'hr', 'manager', 'team_lead']}>
                                    <WFHRequests />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/projects" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <ProjectManagement />
                                  </ProtectedRoute>
                                } />
                                <Route path="employee/settings" element={
                                  <ProtectedRoute allowedRoles={['employee']}>
                                    <SettingsPage />
                                  </ProtectedRoute>
                                } />

                              </Route>

                              {/* 404 Route */}
                              <Route path="*" element={<NotFound />} />
                            </Routes>
                              </Suspense>
                            </CallProvider>
                          </ChatProvider>
                        </NotificationProvider>
                      </HolidayProvider>
                    </LeaveBalanceProvider>
                  </RouteRestorer>
                </WFHProvider>
              </AuthProvider>
            </LanguageProvider>
          </ThemeProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
