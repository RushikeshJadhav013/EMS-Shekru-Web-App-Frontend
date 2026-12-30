export type UserRole = "admin" | "hr" | "manager" | "team_lead" | "teamlead" | "employee" | "staff";

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  branch?: string;
  designation: string;
  joiningDate: string;
  profilePhoto?: string;
  phone?: string;
  alternatePhone?: string;
  address?: string;
  department?: string;
  aboutMe?: string;
  managerId?: string;
  teamLeadId?: string;
  status: "active" | "inactive" | "ex-employee" | "new-joinee";
  company?: string;
  branches?: string;
  branch_id?: string | number;
  company_id?: string | number;
  employeeId?: string;
  createdAt: string;
  updatedAt: string;
  isOnline?: boolean;
}

export interface LoginCredentials {
  email: string;
  otp?: string;
}

export interface AttendanceRecord {
  id: string;
  userId: string;
  date: string;
  checkInTime: string;
  checkOutTime?: string;
  checkInLocation: {
    latitude: number;
    longitude: number;
    address?: string;
  };
  checkOutLocation?: {
    latitude: number;
    longitude: number;
    address?: string;
  };
  checkInSelfie: string;
  checkOutSelfie?: string;
  workHours?: number;
  workSummary?: string;
  workReport?: string;
  workLocation?: string;
  status: "present" | "absent" | "late" | "half-day" | "holiday" | "weekend";
  overtime?: number;
  remarks?: string;
  taskDeadlineReason?: string;
  taskPendingReason?: string; // Deprecated: kept for backward compatibility
  offlineReason?: string | null;

  // New fields from API
  checkInLocationLabel?: string | null;
  checkOutLocationLabel?: string | null;
  checkInStatus?: string | null;
  checkOutStatus?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  employeeId?: string;
  name?: string;
  department?: string;
}

export interface LeaveRequest {
  id: string;
  userId: string;
  leaveType:
  | "sick"
  | "casual"
  | "earned"
  | "maternity"
  | "paternity"
  | "unpaid";
  startDate: string;
  endDate: string;
  reason: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  approvedBy?: string;
  approvedDate?: string;
  rejectionReason?: string;
  documents?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  assignedTo: string[];
  assignedBy: string;
  priority: "low" | "medium" | "high" | "urgent";
  status: "todo" | "in-progress" | "overdue" | "completed" | "cancelled";
  deadline: string;
  startDate: string;
  completedDate?: string;
  projectId?: number | null;
  isOverdue?: boolean | null;
  is_overdue?: boolean | null;
  tags: string[];
  attachments?: string[];
  comments?: TaskComment[];
  progress: number;
  estimatedHours?: number;
  actualHours?: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  userId: string;
  comment: string;
  createdAt: string;
}

export interface Branch {
  id: number | string;
  name: string;
  code: string;
  managerId?: string;
  description?: string;
  status: "active" | "inactive";
  createdAt?: string;
  updatedAt?: string;
  employeeCount?: number;
  budget?: number;
  location?: string;
}

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: "info" | "success" | "warning" | "error";
  read: boolean;
  actionUrl?: string;
  createdAt: string;
}

export interface DashboardStats {
  totalEmployees: number;
  presentToday: number;
  onLeave: number;
  pendingTasks: number;
  completedTasks: number;
  pendingLeaveRequests: number;
  upcomingHolidays: number;
  totalBranches: number;
}

// Chat Types
export interface ChatCallLogPayload {
  callId?: number;
  callType: "audio" | "video" | "unknown";
  callMode?: "individual" | "group";
  outcome:
    | "completed"
    | "ended"
    | "missed"
    | "rejected"
    | "cancelled"
    | "failed"
    | "ongoing"
    | "unknown";
  eventKind?: "started" | "ended" | "missed" | "rejected" | "cancelled" | "failed" | "ongoing";
  participantStatus?: string;
  direction?: "incoming" | "outgoing";
  durationSeconds?: number | null;
  initiatedBy?: string;
  initiatorName?: string;
  groupName?: string;
  startedAt?: string;
  connectedAt?: string;
  endedAt?: string;
  canRejoin?: boolean;
  summaryText?: string;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  senderEmployeeId?: string;
  senderAvatar?: string;
  content: string;
  messageType: "text" | "emoji" | "file" | "image" | "call_log";
  isSystemMessage?: boolean;
  isEditable?: boolean;
  timestamp: string;
  displayTimeIst?: string;
  callLog?: ChatCallLogPayload;
  isRead: boolean;
  replyTo?: string; // ID of message being replied to
  editedAt?: string;
  deletedAt?: string;
}

export interface Chat {
  id: string;
  name: string;
  type: "individual" | "group";
  participants: ChatParticipant[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastMessage?: ChatMessage;
  unreadCount: number;
  isActive: boolean;
  groupAvatar?: string;
  description?: string;
  memberCount?: number;
}

export interface ChatParticipant {
  userId: string;
  userName: string;
  userRole: UserRole;
  employeeId?: string;
  profilePhoto?: string;
  branch: string;
  joinedAt: string;
  isAdmin?: boolean; // For group chats
  lastSeen?: string;
  isOnline?: boolean;
}

export interface CreateChatRequest {
  type: "individual" | "group";
  name?: string; // Required for group chats
  description?: string; // Optional for group chats
  participantIds: string[];
}

export interface ChatPermissions {
  canCreateGroups: boolean;
  canChatWith: UserRole[];
  canViewUsers: UserRole[];
}

// Salary Management Types
export interface SalaryComponent {
  name: string;
  amount: number;
  type: "earning" | "deduction";
  isTaxable: boolean;
}

export interface SalaryStructure {
  id: string;
  userId: string;
  annualCtc: number;
  monthlyBasic: number;
  hra: number;
  specialAllowance: number;
  medicalAllowance: number;
  conveyanceAllowance: number;
  otherAllowance: number;
  professionalTax: number;
  pfEmployer: number;
  pfEmployee: number;
  variablePayType: "none" | "percentage" | "fixed";
  variablePayValue: number;
  variablePay?: number; // Annual variable pay from API
  monthlyGross: number;
  monthlyDeductions: number;
  otherDeduction: number;
  monthlyCtc?: number;
  monthlyInHand: number;
  workingDays: number;
  paymentMode: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  panNumber: string;
  uanNumber: string;
  pfNumber?: string;
  effectiveDate: string;
  createdAt: string;
  updatedAt: string;
  // New fields from API response
  basic_annual?: number;
  hra_annual?: number;
  special_allowance_annual?: number;
  conveyance_annual?: number;
  medical_allowance_annual?: number;
  other_allowance_annual?: number;
  professional_tax_annual?: number;
  other_deduction_annual?: number;
  pf_annual?: number;
  total_earnings_annual?: number;
  total_deductions_annual?: number;
  ctc_annual?: number;
  monthly_ctc?: number;
  monthly_in_hand?: number;
  package_ctc_annual?: number;
  is_active?: boolean;
}

export interface SalaryPreview {
  monthlyBasic: number;
  annualBasic: number;
  hra: number;
  specialAllowance: number;
  medicalAllowance: number;
  conveyanceAllowance: number;
  otherAllowance: number;
  professionalTax: number;
  pfEmployee: number;
  pfEmployer: number;
  variablePay: number;
  monthlyGross: number;
  monthlyDeductions: number;
  otherDeduction: number;
  monthlyInHand: number;
  annualCtc: number;
  pfNo?: string;
}

export interface SalarySlip {
  id: string;
  userId: string;
  month: number;
  year: number;
  slipUrl: string;
  generatedAt: string;
  netPay: number;
}

export interface Increment {
  id: number;
  user_id: number;
  previous_salary: number;
  new_salary: number;
  increment_amount: number;
  increment_percentage: number;
  effective_date: string;
  reason: string;
  approved_by: number;
  letter_sent: boolean;
  letter_sent_at: string | null;
  created_at: string;
}

export interface SalaryCreateData {
  userId: string;
  annualCtc: number;
  variablePayType: "none" | "percentage" | "fixed";
  variablePayValue: number;
  panNumber: string;
  uanNumber: string;
  bankName: string;
  accountNumber: string;
  ifscCode: string;
  workingDays: number;
  paymentMode: string;
}

// Meeting & Reminder Types
export interface MeetingParticipant {
  id?: number;
  user_id?: number;
  user_name?: string;
  name?: string;
  email?: string;
  role?: string;
}

export interface MeetingReminderFields {
  reminder_minutes?: number | null;
  reminder_sent_at?: string | null;
  reminderMinutes?: number | null;
  reminderSentAt?: string | null;
}

export interface Meeting extends MeetingReminderFields {
  id: number;
  meeting_id?: number;
  title: string;
  description: string;
  start_time: string;
  end_time: string;
  meeting_url: string;
  created_by_name?: string;
  created_by_id?: number;
  participants?: MeetingParticipant[];
  type?: "company" | "team" | "project" | "one-to-one" | string;
  team_name?: string;
  project_name?: string;
  team_id?: number;
  project_id?: number;
}

export interface ProjectMeeting extends MeetingReminderFields {
  meeting_id: number;
  id?: number;
  project_id?: number;
  title: string;
  description?: string;
  start_time: string;
  end_time: string;
  meeting_url: string;
  participants?: MeetingParticipant[];
}
