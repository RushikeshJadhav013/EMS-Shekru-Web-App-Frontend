import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Pagination } from '@/components/ui/pagination';
import { toast } from '@/hooks/use-toast';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { cn } from '@/lib/utils';
import {
  Plus,
  Edit,
  Trash2,
  Upload,
  Download,
  Search,
  Users,
  FileSpreadsheet,
  Eye,
  X,
  Loader2,
  User as UserIcon,
  FileText,
  Check,
  ChevronsUpDown,
  Activity,
  MessageCircle,
  ToggleLeft,
  ToggleRight
} from 'lucide-react';
import { format } from 'date-fns';
import { jsPDF } from 'jspdf';
import { useNavigate } from 'react-router-dom';
import { useChat } from '@/contexts/ChatContext';
import { User, type UserRole } from '@/types';
import { useLanguage } from '@/contexts/LanguageContext';
import { useAuth } from '@/contexts/AuthContext';
import { formatDateIST } from '@/utils/timezone';
import { apiService, type EmployeeData } from '@/lib/api';
import SummaryCard from '@/components/ui/SummaryCard';
import { UserCheck, UserX, UserPlus } from 'lucide-react';
import { DatePicker } from '@/components/ui/date-picker';

type ShiftType = 'general' | 'morning' | 'afternoon' | 'night' | 'rotational';

interface ManagerOption {
  id: string;
  name: string;
  email?: string;
  role?: string;
}

interface EmployeeRecord extends User {
  employeeId: string;
  photoUrl?: string;
  resignationDate?: string;
  gender?: 'male' | 'female' | 'other';
  employeeType?: 'contract' | 'permanent';
  countryCode?: string;
  alternatePhone?: string;
  managerId?: string;
  panCard?: string;
  aadharCard?: string;
  shift?: ShiftType;
  company?: string;
  branches?: string;
  companyId?: number;
  branchId?: number;
}

const ALTERNATE_PHONE_STORAGE_KEY = 'staffly_employee_alternate_phones';

const getStoredAlternatePhoneMap = (): Record<string, string> => {
  try {
    const raw = localStorage.getItem(ALTERNATE_PHONE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const saveStoredAlternatePhone = (
  userId?: string | number | null,
  employeeId?: string | null,
  alternatePhone?: string | null,
) => {
  try {
    const map = getStoredAlternatePhoneMap();
    const cleaned = (alternatePhone || '').trim();
    const keys = [
      userId !== undefined && userId !== null && String(userId).trim() ? `id:${String(userId).trim()}` : '',
      employeeId && employeeId.trim() ? `emp:${employeeId.trim().toUpperCase()}` : '',
    ].filter(Boolean);

    keys.forEach((key) => {
      if (cleaned) {
        map[key] = cleaned;
      } else {
        delete map[key];
      }
    });
    localStorage.setItem(ALTERNATE_PHONE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
};

const getStoredAlternatePhone = (
  userId?: string | number | null,
  employeeId?: string | null,
): string => {
  const map = getStoredAlternatePhoneMap();
  const idKey = userId !== undefined && userId !== null && String(userId).trim() ? `id:${String(userId).trim()}` : '';
  const empKey = employeeId && employeeId.trim() ? `emp:${employeeId.trim().toUpperCase()}` : '';
  return (idKey && map[idKey]) || (empKey && map[empKey]) || '';
};

const dedupeDepartments = (list: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  list.forEach((raw) => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  });
  return result;
};

const hasDepartment = (list: string[], target: string): boolean => {
  const normalizedTarget = (target || '').trim().toLowerCase();
  if (!normalizedTarget) return false;
  return list.some((item) => (item || '').trim().toLowerCase() === normalizedTarget);
};

const removeDepartment = (list: string[], target: string): string[] => {
  const normalizedTarget = (target || '').trim().toLowerCase();
  return list.filter((item) => (item || '').trim().toLowerCase() !== normalizedTarget);
};

const normalizeDateForInput = (raw: unknown): string => {
  if (raw === null || raw === undefined) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return '';
  }

  const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    const checkDate = new Date(year, month - 1, day);
    if (
      checkDate.getFullYear() === year &&
      checkDate.getMonth() === month - 1 &&
      checkDate.getDate() === day
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }

  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const checkDate = new Date(year, month - 1, day);
    if (
      checkDate.getFullYear() === year &&
      checkDate.getMonth() === month - 1 &&
      checkDate.getDate() === day
    ) {
      return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return '';
  }

  const parsed = new Date(trimmed);
  if (isNaN(parsed.getTime())) return '';
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const formatDisplayDate = (raw: unknown): string => {
  const normalized = normalizeDateForInput(raw);
  if (!normalized) return '-';
  const [year, month, day] = normalized.split('-').map(Number);
  const localDate = new Date(year, month - 1, day);
  if (isNaN(localDate.getTime())) return '-';
  return format(localDate, 'dd MMM yyyy');
};

const parseLocalDate = (raw?: string): Date | undefined => {
  const normalized = normalizeDateForInput(raw);
  if (!normalized) return undefined;
  const [year, month, day] = normalized.split('-').map(Number);
  const localDate = new Date(year, month - 1, day);
  return isNaN(localDate.getTime()) ? undefined : localDate;
};

const getEmployeeInitials = (name?: unknown): string => {
  if (typeof name !== 'string') return 'U';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

const toCamelCase = (obj: any): any => {
  if (!obj) return obj;
  if (Array.isArray(obj)) return obj.map(toCamelCase);
  if (typeof obj !== 'object') return obj;

  return Object.keys(obj).reduce((acc, key) => {
    const camelKey = key.replace(/_([a-z])/g, (m, p1) => p1.toUpperCase());
    acc[camelKey] = toCamelCase(obj[key]);

    // ✅ Special handling: Map user_id to id field for API compatibility
    if (key === 'user_id') {
      acc['id'] = obj[key];
    }

    return acc;
  }, {} as any);
};

const normalizeStringField = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => normalizeStringField(item).trim())
      .filter(Boolean)
      .join(', ');
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const candidate = obj.name ?? obj.label ?? obj.title ?? '';
    return typeof candidate === 'string' || typeof candidate === 'number' ? String(candidate) : '';
  }
  return '';
};

const mapEmployeeData = (emp: any): EmployeeRecord => {
  if (!emp || typeof emp !== 'object') return emp;
  const mapped = toCamelCase(emp);

  // Normalize core string fields so malformed backend payloads never crash render
  mapped.id = mapped.id ?? mapped.userId ?? emp.id ?? emp.user_id ?? '';
  mapped.employeeId = mapped.employeeId !== undefined && mapped.employeeId !== null ? String(mapped.employeeId) : '';
  mapped.name = normalizeStringField(mapped.name);
  mapped.email = normalizeStringField(mapped.email);
  mapped.department = normalizeStringField(mapped.department);
  mapped.role = normalizeStringField(mapped.role);
  mapped.designation = normalizeStringField(mapped.designation);
  mapped.phone = normalizeStringField(mapped.phone);
  const rawAlternatePhone = normalizeStringField(
    mapped.alternatePhone ||
    emp.alternate_phone ||
    emp.alternate_phone_number ||
    emp.alt_phone ||
    emp.secondary_phone,
  ).trim();
  mapped.alternatePhone =
    rawAlternatePhone || getStoredAlternatePhone(mapped.id, mapped.employeeId);
  mapped.address = normalizeStringField(mapped.address);

  // ✅ Fix photo URLs to include backend base URL
  const baseUrl = import.meta.env.VITE_API_BASE_URL || 'https://api-testing.staffly.space';
  if (typeof mapped.profilePhoto === 'string' && mapped.profilePhoto && !mapped.profilePhoto.startsWith('http')) {
    mapped.profilePhoto = `${baseUrl}/${mapped.profilePhoto}`;
  } else if (typeof mapped.profilePhoto !== 'string') {
    mapped.profilePhoto = undefined;
  }
  if (typeof mapped.photoUrl === 'string' && mapped.photoUrl && !mapped.photoUrl.startsWith('http')) {
    mapped.photoUrl = `${baseUrl}/${mapped.photoUrl}`;
  } else if (typeof mapped.photoUrl !== 'string') {
    mapped.photoUrl = undefined;
  }
  if (!mapped.photoUrl && mapped.profilePhoto) {
    mapped.photoUrl = mapped.profilePhoto;
  }

  // ✅ Map is_active/isActive to status robustly
  // Backend might return is_active as "true"/"false" strings or boolean
  let finalStatus = normalizeStringField(mapped.status) || 'active';
  const rawActive = mapped.isActive !== undefined ? mapped.isActive : emp.is_active;
  const resignationDate = mapped.resignationDate || emp.resignation_date;

  // Only treat as ex-employee if resignation date has ALREADY PASSED (strictly after today)
  const resignationPassed = (() => {
    if (!resignationDate || resignationDate === 'null' || resignationDate === 'undefined') return false;
    try {
      const resDate = new Date(resignationDate);
      resDate.setHours(23, 59, 59, 999); // end of resignation day
      return new Date() > resDate;
    } catch {
      return false;
    }
  })();
  if (resignationPassed) {
    finalStatus = 'ex-employee';
  } else if (rawActive !== undefined && rawActive !== null) {
    const s = String(rawActive).toLowerCase().trim().replace(/[\s_]+/g, '-');
    if (s === 'ex-employee' || String(finalStatus).toLowerCase().trim().replace(/[\s_]+/g, '-') === 'ex-employee' || String(emp.status || '').toLowerCase().trim().replace(/[\s_]+/g, '-') === 'ex-employee') {
      finalStatus = 'ex-employee';
    } else if (s === 'true' || rawActive === true || s === 'active') {
      finalStatus = 'active';
    } else if (s === 'false' || rawActive === false || s === 'inactive') {
      finalStatus = 'inactive';
    }
  } else if (String(finalStatus).toLowerCase().trim().replace(/[\s_]+/g, '-') === 'ex-employee' || String(emp.status || '').toLowerCase().trim().replace(/[\s_]+/g, '-') === 'ex-employee') {
    finalStatus = 'ex-employee';
  }
  mapped.status = finalStatus;

  // ✅ Ensure shift field is properly set (handle multiple possible field names)
  if (!mapped.shift && (mapped.shiftType || emp.shift_type)) {
    mapped.shift = mapped.shiftType || emp.shift_type;
  }

  // Normalize joiningDate and resignationDate consistently across list/edit/view
  mapped.joiningDate = normalizeDateForInput(mapped.joiningDate ?? emp.joining_date ?? emp.joiningDate);
  mapped.resignationDate = normalizeDateForInput(mapped.resignationDate ?? emp.resignation_date ?? emp.resignationDate) || undefined;

  return mapped;
};

type BulkUploadResult = {
  row: number;
  employeeId: string;
  name: string;
  status: 'success' | 'failed';
  message?: string;
};

const normalizeHeader = (header: string) =>
  header.replace(/[^a-z0-9]/gi, '').toLowerCase();

const parseCSVLine = (line: string): string[] => {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  result.push(current.trim());
  return result;
};

const isValidEmail = (email: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const isValidPan = (pan: string) => /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan);

const isValidAadhar = (aadhar: string) => /^\d{4}-\d{4}-\d{4}$/.test(aadhar);

const normalizeCountryCode = (value?: string) => {
  if (!value) return '+91';
  const trimmed = value.trim();
  if (!trimmed) return '+91';
  const digits = trimmed.replace(/[^0-9]/g, '');
  if (!digits) return '+91';
  const cleaned = digits.replace(/^0+/, '') || digits;
  return `+${cleaned}`;
};

const sanitizePhoneDigits = (rawDigits: string, countryCode: string) => {
  let digits = rawDigits.replace(/[^0-9]/g, '');
  if (!digits) return '';

  const countryDigits = countryCode.replace('+', '');
  if (
    countryDigits &&
    digits.startsWith(countryDigits) &&
    digits.length > countryDigits.length + 5
  ) {
    digits = digits.slice(countryDigits.length);
  }

  if (countryCode === '+91') {
    if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    if (digits.length > 10) {
      digits = digits.slice(-10);
    }
  }

  return digits;
};

const isValidPhone = (digits: string, countryCode: string) => {
  if (!digits) return true;
  if (countryCode === '+91') {
    return digits.length === 10;
  }
  return digits.length >= 6 && digits.length <= 15;
};

const parsePhoneValue = (value: string, preferredCode?: string) => {
  const fallbackCode = normalizeCountryCode(preferredCode);

  if (!value) {
    return { countryCode: fallbackCode, digits: '' };
  }

  const trimmed = value.trim();
  let detectedCode = fallbackCode;

  if (!preferredCode) {
    const prefixMatch = trimmed.match(/^(\+\d{1,3})/);
    if (prefixMatch) {
      detectedCode = normalizeCountryCode(prefixMatch[1]);
      const rest = trimmed.slice(prefixMatch[1].length);
      const digits = sanitizePhoneDigits(rest.replace(/[^0-9]/g, ''), detectedCode);
      return { countryCode: detectedCode, digits };
    }

    if (trimmed.includes('-')) {
      const [code, ...rest] = trimmed.split('-');
      if (code.startsWith('+')) {
        detectedCode = normalizeCountryCode(code);
        const digits = sanitizePhoneDigits(rest.join('-'), detectedCode);
        return { countryCode: detectedCode, digits };
      }
    }
  }

  const digits = sanitizePhoneDigits(trimmed, detectedCode);
  return { countryCode: detectedCode, digits };
};

const normalizeRole = (input: string) => {
  if (!input) return 'Employee';
  const key = input.replace(/[\s_]+/g, '').toLowerCase(); // Remove spaces and underscores
  switch (key) {
    case 'admin':
      return 'Admin';
    case 'hr':
      return 'HR';
    case 'manager':
      return 'Manager';
    case 'teamlead':
    case 'teamleader':
      return 'TeamLead';
    default:
      return input.charAt(0).toUpperCase() + input.slice(1).toLowerCase();
  }
};

const getInternalRole = (input: string): UserRole => {
  if (!input) return 'employee';
  const key = input.replace(/[\s_]+/g, '').toLowerCase();
  switch (key) {
    case 'admin': return 'admin';
    case 'hr': return 'hr';
    case 'manager': return 'manager';
    case 'teamlead':
    case 'teamleader':
    case 'team_lead': return 'team_lead';
    default: return 'employee';
  }
};

const ROLE_COLOR_MAP: Record<string, string> = {
  hr: '#7C3AED',        // Violet
  manager: '#2563EB',   // Corporate Blue
  team_lead: '#D97706', // Rich Amber
  employee: '#0D9488',  // Deep Teal
  admin: '#DC2626',     // Crimson
};

const shiftDisplayMap: Record<string, { label: string; backend: ShiftType }> = {
  general: { label: 'General (GS)', backend: 'general' },
  gs: { label: 'General (GS)', backend: 'general' },
  morning: { label: 'Morning', backend: 'morning' },
  afternoon: { label: 'Afternoon', backend: 'afternoon' },
  night: { label: 'Night', backend: 'night' },
  rotational: { label: 'Rotational', backend: 'rotational' },
  rotating: { label: 'Rotational', backend: 'rotational' },
};

const shiftOptions = [
  { value: 'general', label: 'General (GS)' },
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'night', label: 'Night' },
  { value: 'rotational', label: 'Rotational' },
];

const normalizeShift = (input: string): ShiftType | '' => {
  if (!input) return '';
  const key = input.trim().toLowerCase();
  if (shiftDisplayMap[key]) {
    return shiftDisplayMap[key].backend;
  }
  return '';
};

const normalizeEmployeeType = (input: string) => {
  if (!input) return '';
  const key = input.trim().toLowerCase();
  if (key === 'permanent') return 'permanent';
  if (key === 'contract' || key === 'contract-based' || key === 'contractual') return 'contract';
  return '';
};

const isDuplicateErrorMessage = (message?: string) => {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('already exists') ||
    lower.includes('already registered') ||
    lower.includes('duplicate') ||
    lower.includes('integrity error')
  );
};

const normalizeAadharNumber = (value?: string | null): string =>
  String(value || '').replace(/\D/g, '');

const normalizePanNumber = (value?: string | null): string =>
  String(value || '').trim().replace(/\s+/g, '').toUpperCase();

const sanitizeSensitiveErrorText = (text: string): string =>
  text
    .replace(/\b\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, 'XXXX-XXXX-XXXX')
    .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/gi, 'XXXXX0000X');

const focusFormField = (focusId: string, scrollId: string = focusId) => {
  window.requestAnimationFrame(() => {
    const scrollTarget = document.getElementById(scrollId) || document.getElementById(focusId);
    const focusTarget = document.getElementById(focusId) || scrollTarget;
    scrollTarget?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (focusTarget && typeof focusTarget.focus === 'function') {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch {
        focusTarget.focus();
      }
    }
  });
};

const formatDuplicateErrorMessage = (message: string, employeeId?: string, email?: string) => {
  if (isDuplicateErrorMessage(message)) {
    const identifiers = [
      employeeId ? `ID ${employeeId}` : null,
      email || null,
    ].filter(Boolean);
    const tag = identifiers.length ? ` (${identifiers.join(' / ')})` : '';
    return `Employee already exists${tag}.`;
  }
  return sanitizeSensitiveErrorText(message || 'Failed to create employee');
};

/**
 * Returns a trimmed designation string if valid, or null when missing/empty/sentinel.
 */
const formatDesignation = (value?: string | null): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'undefined') {
    return null;
  }
  return trimmed;
};

/**
 * Returns true when an employee status represents an Ex Employee.
 */
const isExEmployeeStatus = (status?: string | null): boolean => {
  const normalized = String(status || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  return normalized === 'ex-employee';
};

/**
 * Returns true if an active/inactive employee's joiningDate falls within the current calendar month and year.
 */
const isCurrentMonthNewJoiner = (emp: { status?: string; joiningDate?: string }): boolean => {
  if (emp.status === 'ex-employee' || (emp.status !== 'active' && emp.status !== 'inactive')) {
    return false;
  }
  if (!emp.joiningDate) return false;

  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const ymdMatch = String(emp.joiningDate).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const checkDate = new Date(year, month - 1, day);
    if (
      checkDate.getFullYear() !== year ||
      checkDate.getMonth() !== month - 1 ||
      checkDate.getDate() !== day
    ) {
      return false;
    }
    return year === currentYear && month === currentMonth;
  }

  try {
    const joinDate = new Date(emp.joiningDate);
    if (isNaN(joinDate.getTime())) return false;
    return joinDate.getFullYear() === currentYear && joinDate.getMonth() + 1 === currentMonth;
  } catch {
    return false;
  }
};

const matchesEmployeeDirectoryFilters = (
  emp: EmployeeRecord | null | undefined,
  filters: {
    search?: string;
    department: string;
    role: string;
    status: string;
  },
): boolean => {
  if (!emp) return false;
  // Exclude Admin users - Admin should not appear in employee lists
  if (emp.role === 'admin') {
    return false;
  }

  const query = (filters.search ?? '').trim().toLowerCase();
  if (query) {
    const name = String(emp.name ?? '');
    const employeeId = String(emp.employeeId ?? '');
    const email = String(emp.email ?? '');
    const matchesSearch =
      name.toLowerCase().includes(query) ||
      employeeId.toLowerCase().includes(query) ||
      email.toLowerCase().includes(query);
    if (!matchesSearch) return false;
  }

  const deptStr = typeof emp.department === 'string' ? emp.department : normalizeStringField(emp.department);
  const matchesDepartment =
    filters.department === 'all' ||
    (deptStr
      ? deptStr
          .split(',')
          .map((d: string) => d.trim().toLowerCase())
          .includes(filters.department.toLowerCase())
      : false);
  if (!matchesDepartment) return false;

  const roleStr = typeof emp.role === 'string' ? emp.role : normalizeStringField(emp.role);
  const matchesRole =
    filters.role === 'all' ||
    (Boolean(roleStr) &&
      roleStr.toLowerCase().replace(/[\s_]+/g, '') ===
        filters.role.toLowerCase().replace(/[\s_]+/g, ''));
  if (!matchesRole) return false;

  const statusStr = typeof emp.status === 'string' ? emp.status : normalizeStringField(emp.status);
  if (filters.status === 'all') {
    // Ex Employees must only be shown when explicitly filtering by Ex Employee
    return !isExEmployeeStatus(statusStr);
  }
  if (filters.status === 'new-joinee') {
    return !isExEmployeeStatus(statusStr) && isCurrentMonthNewJoiner(emp);
  }
  if (filters.status === 'ex-employee') {
    return isExEmployeeStatus(statusStr);
  }
  return Boolean(statusStr) && statusStr.toLowerCase() === filters.status.toLowerCase();
};

const formatRoleForExport = (role?: string): string => {
  if (!role) return '-';
  return role
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
};

const formatStatusForExport = (status?: string): string => {
  if (!status) return '-';
  if (isExEmployeeStatus(status)) return 'Ex-Employee';
  return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
};

const escapeCSVCell = (value: unknown): string => {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const buildEmployeeExportCSVBlob = (records: EmployeeRecord[]): Blob => {
  const headers = [
    'Employee ID',
    'Name',
    'Email',
    'Department',
    'Role',
    'Designation',
    'Phone',
    'Alternate Phone',
    'Joining Date',
    'Status',
    'Shift',
    'Employee Type',
  ];

  const rows = records.map((emp) => [
    emp.employeeId || '-',
    emp.name || '-',
    emp.email || '-',
    emp.department || '-',
    formatRoleForExport(emp.role),
    formatDesignation(emp.designation) || '-',
    emp.phone || '-',
    emp.alternatePhone || '-',
    formatDisplayDate(emp.joiningDate),
    formatStatusForExport(emp.status),
    emp.shift ? emp.shift.charAt(0).toUpperCase() + emp.shift.slice(1) : '-',
    emp.employeeType ? emp.employeeType.charAt(0).toUpperCase() + emp.employeeType.slice(1) : '-',
  ]);

  const csvContent = [
    headers.map(escapeCSVCell).join(','),
    ...rows.map((row) => row.map(escapeCSVCell).join(',')),
  ].join('\r\n');

  return new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
};

const buildEmployeeExportPDFBlob = (
  records: EmployeeRecord[],
  filters: { status: string; department: string; role: string },
): Blob => {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const margin = 36;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const tableWidth = pageWidth - margin * 2;

  const columns = [
    { title: 'Employee ID', width: tableWidth * 0.11 },
    { title: 'Name', width: tableWidth * 0.14 },
    { title: 'Email', width: tableWidth * 0.19 },
    { title: 'Department', width: tableWidth * 0.16 },
    { title: 'Role', width: tableWidth * 0.09 },
    { title: 'Designation', width: tableWidth * 0.13 },
    { title: 'Phone', width: tableWidth * 0.1 },
    { title: 'Status', width: tableWidth * 0.08 },
  ];

  const statusLabel =
    filters.status === 'all' ? 'All Status' : formatStatusForExport(filters.status);
  const deptLabel = filters.department === 'all' ? 'All Departments' : filters.department;
  const roleLabel = filters.role === 'all' ? 'All Roles' : formatRoleForExport(filters.role);
  const headerHeight = 24;
  let y = 96;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(15, 23, 42);
    doc.text('Employee Directory Report', margin, 42);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Filters: Status: ${statusLabel}  |  Department: ${deptLabel}  |  Role: ${roleLabel}`,
      margin,
      62,
    );
    doc.text(`Generated: ${formatDateIST(new Date(), 'MMM dd, yyyy')}`, margin, 78);
    doc.text(`Total Employees: ${records.length}`, pageWidth - margin, 78, { align: 'right' });

    doc.setFillColor(79, 70, 229);
    doc.rect(margin, y, tableWidth, headerHeight, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);

    let x = margin;
    columns.forEach((col) => {
      doc.text(col.title, x + 6, y + 15);
      x += col.width;
    });
    y += headerHeight;
  };

  drawHeader();

  records.forEach((emp, index) => {
    const values = [
      emp.employeeId || '-',
      emp.name || '-',
      emp.email || '-',
      emp.department || '-',
      formatRoleForExport(emp.role),
      formatDesignation(emp.designation) || '-',
      emp.phone || '-',
      formatStatusForExport(emp.status),
    ];

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);

    const cellLines = values.map((val, colIdx) => {
      const lines = doc.splitTextToSize(String(val || '-'), columns[colIdx].width - 12);
      if (lines.length <= 4) return lines;
      const clipped = lines.slice(0, 4);
      clipped[3] = `${String(clipped[3]).slice(0, Math.max(0, String(clipped[3]).length - 3))}...`;
      return clipped;
    });

    const rowHeight = Math.max(24, Math.max(...cellLines.map((l) => l.length)) * 10 + 10);

    if (y + rowHeight > pageHeight - margin) {
      doc.addPage();
      y = 96;
      drawHeader();
    }

    if (index % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, tableWidth, rowHeight, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowHeight, margin + tableWidth, y + rowHeight);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);

    let x = margin;
    cellLines.forEach((lines, colIdx) => {
      doc.text(lines, x + 6, y + 14);
      x += columns[colIdx].width;
    });

    y += rowHeight;
  });

  return doc.output('blob');
};


export default function EmployeeManagement() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const { createChat } = useChat();
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [allEmployees, setAllEmployees] = useState<EmployeeRecord[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDepartment, setSelectedDepartment] = useState('all');
  const [selectedRole, setSelectedRole] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [overallStats, setOverallStats] = useState({
    total: 0,
    active: 0,
    inactive: 0,
    exEmployee: 0,
    newJoiners: 0
  });
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const { user } = useAuth();
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeRecord | null>(null);
  const [isViewDialogOpen, setIsViewDialogOpen] = useState(false);
  const [viewEmployee, setViewEmployee] = useState<EmployeeRecord | null>(null);
  const [formData, setFormData] = useState<Partial<EmployeeRecord>>({
    name: '',
    email: '',
    employeeId: '',
    department: '',
    role: 'employee',
    designation: '',
    phone: '',
    alternatePhone: '',
    address: '',
    joiningDate: new Date().toISOString().split('T')[0],
    status: 'active',
    resignationDate: undefined,
    gender: undefined,
    employeeType: undefined,
    countryCode: '+91',
    managerId: '',
    panCard: '',
    aadharCard: '',
    shift: undefined,
    company: '',
    branches: '',
    companyId: undefined,
    branchId: undefined
  });

  // For multiple department assignment (HR and Manager roles)
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([]);

  // Address fields
  const [addressFields, setAddressFields] = useState({
    houseNo: '',
    street: '',
    area: '',
    city: '',
    pincode: '',
    state: ''
  });

  const [bulkData, setBulkData] = useState('');
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkSummary, setBulkSummary] = useState<BulkUploadResult[]>([]);
  const [isBulkUploading, setIsBulkUploading] = useState(false);

  // Export dialog states
  const [isExportDialogOpen, setIsExportDialogOpen] = useState(false);
  const [exportType, setExportType] = useState<'csv' | 'pdf' | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>('');
  const [managers, setManagers] = useState<ManagerOption[]>([]);
  const [isManagersLoading, setIsManagersLoading] = useState(false);
  const [managerLoadError, setManagerLoadError] = useState<string | null>(null);
  const [profilePhotoError, setProfilePhotoError] = useState<string>('');
  const [nameError, setNameError] = useState<string>('');
  const [employeeIdError, setEmployeeIdError] = useState<string>('');
  const [roleError, setRoleError] = useState<string>('');
  const [departmentError, setDepartmentError] = useState<string>('');
  const [managerIdError, setManagerIdError] = useState<string>('');
  const [phoneError, setPhoneError] = useState<string>('');
  const [alternatePhoneError, setAlternatePhoneError] = useState<string>('');
  const [emailError, setEmailError] = useState<string>('');
  const [joiningDateError, setJoiningDateError] = useState<string>('');
  const [resignationDateError, setResignationDateError] = useState<string>('');
  const [genderError, setGenderError] = useState<string>('');
  const [designationError, setDesignationError] = useState<string>('');
  const [shiftError, setShiftError] = useState<string>('');
  const [employeeTypeError, setEmployeeTypeError] = useState<string>('');
  const [addressErrors, setAddressErrors] = useState({
    houseNo: '',
    street: '',
    area: '',
    city: '',
    pincode: '',
    state: '',
  });
  const [panCardError, setPanCardError] = useState<string>('');
  const [aadharCardError, setAadharCardError] = useState<string>('');
  const [panCardDuplicateError, setPanCardDuplicateError] = useState<string>('');
  const [aadharCardDuplicateError, setAadharCardDuplicateError] = useState<string>('');

  // Export filters
  const [exportFilters, setExportFilters] = useState({
    department: 'all',
    role: 'all',
    status: 'all'
  });

  // API states
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState<string | null>(null);
  const [isCreatingDepartment, setIsCreatingDepartment] = useState(false);
  const [deptSearchValue, setDeptSearchValue] = useState('');
  const [isDeptPopoverOpen, setIsDeptPopoverOpen] = useState(false);
  const createDeptDropdownRef = useRef<HTMLDivElement | null>(null);
  const editDeptDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isDeptPopoverOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      const inCreate = createDeptDropdownRef.current?.contains(target);
      const inEdit = editDeptDropdownRef.current?.contains(target);
      if (!inCreate && !inEdit) {
        setIsDeptPopoverOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsDeptPopoverOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isDeptPopoverOpen]);
  const [activeScopeError, setActiveScopeError] = useState(false);
  const [debugBranchId, setDebugBranchId] = useState(localStorage.getItem('branchId') || '');
  const [debugCompanyId, setDebugCompanyId] = useState(localStorage.getItem('companyId') || '');

  const handleCreateDepartment = async (deptName: string) => {
    if (!deptName.trim()) return;

    // Check if already exists (case-insensitive)
    const exists = departments.some(d => d.toLowerCase() === deptName.trim().toLowerCase());
    if (exists) {
      const existingName = departments.find(d => d.toLowerCase() === deptName.trim().toLowerCase());
      setFormData(prev => ({ ...prev, department: existingName }));
      setDepartmentError('');
      setIsDeptPopoverOpen(false);
      setDeptSearchValue('');
      return existingName;
    }

    setIsCreatingDepartment(true);
    try {
      // Sanitize department name
      const sanitizedDeptName = deptName.trim().replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
      if (!sanitizedDeptName) {
        toast({ title: 'Invalid Name', description: 'Department name cannot be empty or only emojis', variant: 'destructive' });
        return;
      }

      // Generate a code (uppercase, alphanumeric)
      const code = sanitizedDeptName.toUpperCase().replace(/\s+/g, '_').replace(/[^A-Z0-9_]/g, '');

      const newDept = await apiService.createDepartment({
        name: sanitizedDeptName,
        code: code || `DEPT_${Date.now().toString().slice(-4)}`,
        status: 'active'
      });

      if (newDept && typeof newDept.name === 'string' && newDept.name.trim()) {
        const cleanDeptName = newDept.name.trim();
        setDepartments(prev =>
          Array.from(
            new Set([...prev, cleanDeptName].filter((d): d is string => typeof d === 'string' && d.trim().length > 0))
          ).sort()
        );
        setFormData(prev => ({ ...prev, department: cleanDeptName }));
        setDepartmentError('');
        if (isHROrManager) {
          setSelectedDepartments((prev) => dedupeDepartments([...prev, cleanDeptName]));
        }
        setIsDeptPopoverOpen(false);
        setDeptSearchValue('');
        toast({ title: 'Success', description: `Department "${cleanDeptName}" created successfully` });
        return cleanDeptName;
      }
    } catch (error: any) {
      console.error('Failed to create department:', error);
      toast({
        title: 'Error',
        description: error.message || 'Failed to create department',
        variant: 'destructive'
      });
    } finally {
      setIsCreatingDepartment(false);
    }
  };

  // Delete confirmation states
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [employeeToDelete, setEmployeeToDelete] = useState<EmployeeRecord | null>(null);

  // Pagination states
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(20);

  // Bulk selection state
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<string[]>([]);
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);

  const createFileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const bulkFileInputRef = useRef<HTMLInputElement>(null);

  const isHR = (formData.role as any) === 'hr';
  const isManager = (formData.role as any) === 'manager';
  const isHROrManager = isHR || isManager;

  const visibleDepartments = useMemo(() => {
    const validDepartments = departments.filter((d): d is string => typeof d === 'string' && d.trim().length > 0);
    if (isHR) return validDepartments;
    return validDepartments.filter(d => d.toLowerCase() !== 'hr');
  }, [departments, isHR]);

  const countryCodes = [
    { code: '+91', flag: '🇮🇳', name: 'India' },
    { code: '+1', flag: '🇺🇸', name: 'United States' },
    { code: '+44', flag: '🇬🇧', name: 'United Kingdom' },
    { code: '+61', flag: '🇦🇺', name: 'Australia' },
    { code: '+81', flag: '🇯🇵', name: 'Japan' },
  ];

  // Debounce search query
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 450);
    return () => {
      clearTimeout(handler);
    };
  }, [searchQuery]);

  const mergeUniqueEmployees = (lists: EmployeeRecord[][]): EmployeeRecord[] => {
    const byKey = new Map<string, EmployeeRecord>();
    lists.flat().forEach((emp) => {
      if (!emp) return;
      const key = emp.id ? `id:${String(emp.id)}` : `emp:${String(emp.employeeId || '').toUpperCase()}`;
      if (!key || key === 'emp:') return;
      byKey.set(key, emp);
    });
    return Array.from(byKey.values());
  };

  const knownEmployees = useMemo(
    () => mergeUniqueEmployees([allEmployees, employees]),
    [allEmployees, employees]
  );

  const loadAllEmployeesForValidation = async (): Promise<EmployeeRecord[]> => {
    try {
      const [allData, exData] = await Promise.all([
        apiService.getEmployees({ is_active: 'all' }),
        apiService.getEmployees({ is_active: 'ex-employee' }),
      ]);
      const mappedAll = Array.isArray(allData) ? allData.map(mapEmployeeData).filter(Boolean) : [];
      const mappedEx = Array.isArray(exData) ? exData.map(mapEmployeeData).filter(Boolean) : [];
      const merged = mergeUniqueEmployees([mappedAll, mappedEx]);
      setAllEmployees(merged);
      return merged;
    } catch {
      return knownEmployees;
    }
  };

  const fetchStats = async () => {
    try {
      // Fetch 'all' status employees to calculate active and inactive
      const allData = await apiService.getEmployees({ is_active: 'all' });
      // Fetch 'ex-employee' status employees
      const exData = await apiService.getEmployees({ is_active: 'ex-employee' });

      const mappedAll = Array.isArray(allData) ? allData.map(mapEmployeeData).filter(Boolean) : [];
      const mappedEx = Array.isArray(exData) ? exData.map(mapEmployeeData).filter(Boolean) : [];
      setAllEmployees(mergeUniqueEmployees([mappedAll, mappedEx]));

      // Exclude Admin users from the stats to align with the list view logic
      const filteredAll = mappedAll.filter((e: any) => e && e.role !== 'admin');
      const filteredEx = mappedEx.filter((e: any) => e && e.role !== 'admin');

      const activeCount = filteredAll.filter((e: any) => e.status === 'active').length;
      const inactiveCount = filteredAll.filter((e: any) => e.status === 'inactive').length;
      const exCount = filteredEx.length;
      const totalCount = activeCount + inactiveCount + exCount;

      const newJoinersCount = filteredAll.filter(isCurrentMonthNewJoiner).length;

      setOverallStats({
        total: totalCount,
        active: activeCount,
        inactive: inactiveCount,
        exEmployee: exCount,
        newJoiners: newJoinersCount
      });
    } catch (error) {
      console.error('Failed to fetch stats:', error);
    }
  };

  const fetchEmployees = async (
    search = debouncedSearchQuery,
    status = selectedStatus,
    dept = selectedDepartment,
    role = selectedRole
  ) => {
    setIsLoading(true);
    try {
      if (status === 'new-joinee') {
        const allData = await apiService.getEmployees({
          is_active: 'all',
          search: search || undefined,
          department: dept !== 'all' ? dept : undefined,
          role: role !== 'all' ? role : undefined,
        });
        const mappedAll = Array.isArray(allData) ? allData.map(mapEmployeeData).filter(Boolean) : [];
        const activeAndInactive = mappedAll.filter(emp => emp && emp.status !== 'ex-employee' && (emp.status === 'active' || emp.status === 'inactive'));
        setEmployees(activeAndInactive);
      } else {
        const is_active_val = status === 'all' ? 'all' : (status === 'active' ? 'true' : (status === 'inactive' ? 'false' : 'ex-employee'));
        const data = await apiService.getEmployees({
          is_active: is_active_val,
          search: search || undefined,
          department: dept !== 'all' ? dept : undefined,
          role: role !== 'all' ? role : undefined,
        });
        const mappedData = Array.isArray(data) ? data.map(mapEmployeeData).filter(Boolean) : [];
        const sanitizedData = status === 'all'
          ? mappedData.filter(emp => emp && !isExEmployeeStatus(emp.status))
          : mappedData;
        setEmployees(sanitizedData);
      }
    } catch (error: any) {
      console.error('Failed to fetch employees:', error);
      const errorMessage = error.message || '';
      if (error.status === 409 || errorMessage.includes('Multiple company') || errorMessage.includes('409') || errorMessage.includes('Scope conflict')) {
        setActiveScopeError(true);
      }
      toast({
        title: 'Error',
        description: error.message || 'Failed to load employees. Please try again.',
        variant: 'destructive'
      });
    } finally {
      setIsLoading(false);
    }
  };

  const loadManagers = async () => {
    setIsManagersLoading(true);
    setManagerLoadError(null);
    try {
      let managerSource: any[] | null = null;
      try {
        const res = await apiService.getBranchManagers();
        if (Array.isArray(res)) {
          managerSource = res;
        } else if (res && typeof res === 'object') {
          const payload = res as Record<string, unknown>;
          if (Array.isArray(payload.managers)) {
            managerSource = payload.managers;
          } else if (Array.isArray(payload.data)) {
            managerSource = payload.data;
          }
        }
      } catch {
        // Fall back to active employees directory when dedicated managers endpoint fails
      }

      if (!Array.isArray(managerSource) || managerSource.length === 0) {
        const empRes = await apiService.getEmployees({ is_active: 'true' });
        const empList = Array.isArray(empRes) ? empRes : [];
        const roleMatches = empList.filter((entry: any) => {
          const roleKey = String(entry?.role ?? '').replace(/[\s_]+/g, '').toLowerCase();
          return ['manager', 'admin', 'hr', 'teamlead'].includes(roleKey);
        });
        managerSource = roleMatches.length > 0 ? roleMatches : empList;
      }

      const seenIds = new Set<string>();
      const normalizedManagers: ManagerOption[] = (managerSource || [])
        .map((entry: any) => {
          const idCandidate = entry?.user_id ?? entry?.userId ?? entry?.id;
          const numericId = Number(idCandidate);
          const name = normalizeStringField(entry?.name ?? entry?.full_name ?? '').trim();
          return {
            id: Number.isInteger(numericId) && numericId > 0 ? String(numericId) : '',
            name,
            email: normalizeStringField(entry?.email ?? entry?.work_email ?? '').trim() || undefined,
            role: normalizeStringField(entry?.role ?? '').trim() || undefined,
          };
        })
        .filter((mgr: ManagerOption) => {
          if (!mgr.id || !mgr.name || seenIds.has(mgr.id)) return false;
          seenIds.add(mgr.id);
          return true;
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      if (normalizedManagers.length === 0) {
        setManagerLoadError('No active managers available.');
      }
      setManagers(normalizedManagers);
    } catch (error) {
      console.error('Failed to load managers:', error);
      setManagerLoadError(error instanceof Error ? error.message : 'Failed to load managers');
    } finally {
      setIsManagersLoading(false);
    }
  };

  // Initial load of departments and stats
  useEffect(() => {
    const fetchDepartments = async () => {
      try {
        const departmentData: unknown = await apiService.getDepartmentNames();
        const deptPayload = departmentData && typeof departmentData === 'object'
          ? (departmentData as Record<string, unknown>)
          : null;
        const rawList: unknown[] = Array.isArray(departmentData)
          ? departmentData
          : Array.isArray(deptPayload?.departments)
            ? (deptPayload.departments as unknown[])
            : Array.isArray(deptPayload?.data)
              ? (deptPayload.data as unknown[])
              : [];
        const departmentNames = Array.from(
          new Set(
            rawList
              .map((dept) => {
                if (typeof dept === 'string') return dept;
                if (dept && typeof dept === 'object' && 'name' in dept) {
                  return (dept as { name?: unknown }).name;
                }
                return undefined;
              })
              .filter((name): name is string => typeof name === 'string' && name.trim().length > 0)
              .map((name) => name.trim())
          )
        ).sort();
        setDepartments(departmentNames);
      } catch (error) {
        console.error('Failed to fetch departments:', error);
        toast({
          title: 'Warning',
          description: 'Failed to load departments. Please create departments first.',
          variant: 'destructive'
        });
      }
    };

    fetchDepartments();
    fetchStats();
    void loadManagers();
  }, []);

  // Fetch employees when filters change
  useEffect(() => {
    fetchEmployees(debouncedSearchQuery, selectedStatus, selectedDepartment, selectedRole);
  }, [debouncedSearchQuery, selectedStatus, selectedDepartment, selectedRole]);


  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) =>
      matchesEmployeeDirectoryFilters(emp, {
        search: searchQuery,
        department: selectedDepartment,
        role: selectedRole,
        status: selectedStatus,
      }),
    );
  }, [employees, searchQuery, selectedDepartment, selectedRole, selectedStatus]);

  // Paginated employees
  const paginatedEmployees = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    return filteredEmployees.slice(startIndex, endIndex);
  }, [filteredEmployees, currentPage, itemsPerPage]);

  const totalPages = Math.ceil(filteredEmployees.length / itemsPerPage);



  // Reset to first page when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, selectedDepartment, selectedRole, selectedStatus]);

  // Reset to first page when items per page changes
  useEffect(() => {
    setCurrentPage(1);
  }, [itemsPerPage]);

  const validateName = (name: string) => {
    if (!name || !name.trim()) {
      setNameError('Name is required');
      return false;
    }
    setNameError('');
    return true;
  };

  const getEmailValidationError = (email: string): string => {
    if (!email || !email.trim()) {
      return 'Email is required';
    }

    // More strict email validation
    // Allows: letters, numbers, dots, hyphens, underscores in local part
    // Rejects: special characters like *, !, #, $, %, etc.
    const emailRegex = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

    if (!emailRegex.test(email)) {
      return 'Please enter a valid email address (e.g., user@example.com)';
    }

    // Additional checks
    if (email.includes('..')) {
      return 'Email cannot contain consecutive dots';
    }

    if (email.startsWith('.') || email.includes('@.') || email.includes('.@')) {
      return 'Email cannot start or end with a dot around @';
    }

    // Check for invalid characters
    const invalidChars = /[*!#$%^&()+=\x5B\]{}|\\;:'",<>?/]/;
    if (invalidChars.test(email)) {
      return 'Email contains invalid characters (*, !, #, etc.)';
    }

    return '';
  };

  const validateEmail = (email: string) => {
    const error = getEmailValidationError(email);
    setEmailError(error);
    return !error;
  };

  const validateEmployeeId = (
    employeeId: string,
    isEdit: boolean = false,
    employeeList: EmployeeRecord[] = knownEmployees
  ) => {
    if (!employeeId) {
      return { valid: false, message: 'Employee ID is required' };
    }

    // Force uppercase check
    const upperId = employeeId.toUpperCase();

    // Check for duplicates across all known employees
    const isDuplicate = employeeList.some(emp => {
      // If we are editing, ignore the employee being edited
      // Compare as strings to handle number/string type mismatches
      if (isEdit && selectedEmployee) {
        if (String(emp.id) === String(selectedEmployee.id)) return false;
      }
      return emp.employeeId && emp.employeeId.toUpperCase() === upperId;
    });

    if (isDuplicate) {
      return { valid: false, message: 'Employee ID already exists. Please choose a unique ID.' };
    }

    // Check if it contains at least one letter
    if (!/[A-Z]/.test(upperId)) {
      return { valid: false, message: 'Employee ID must contain at least one letter' };
    }

    // Check if it contains at least one number
    if (!/[0-9]/.test(upperId)) {
      return { valid: false, message: 'Employee ID must contain at least one number' };
    }

    // Check if it only contains uppercase letters and numbers
    if (!/^[A-Z0-9]+$/.test(upperId)) {
      return { valid: false, message: 'Employee ID can only contain uppercase letters and numbers' };
    }

    return { valid: true, message: '' };
  };

  const getPhoneValidationError = (phone: string, countryCode: string): string => {
    const digits = (phone || '').replace(/[^0-9]/g, '');
    if (!digits) {
      return 'Phone is required';
    }

    if (countryCode === '+91') {
      if (digits.length !== 10) {
        return 'Indian phone numbers must be exactly 10 digits';
      }
      const phoneRegex = /^[6789]\d{9}$/;
      if (!phoneRegex.test(digits)) {
        return 'Indian phone numbers must start with 6, 7, 8, or 9 and be exactly 10 digits';
      }
    } else if (digits.length > 15) {
      return 'Phone number cannot exceed 15 digits';
    }

    return '';
  };

  const getDesignationValidationError = (designation: string): string => {
    const trimmed = (designation || '').trim();
    if (!trimmed) {
      return 'Designation is required';
    }
    if (trimmed.length < 2) {
      return 'Designation must be at least 2 characters';
    }
    return '';
  };

  const getAlternatePhoneValidationError = (
    alternatePhone: string,
    primaryPhoneDigits: string,
    countryCode: string,
    isRequired = false,
  ): string => {
    const digits = (alternatePhone || '').replace(/[^0-9]/g, '');
    if (!digits) {
      return isRequired ? 'Alternate phone number is required' : '';
    }

    if (countryCode === '+91') {
      if (digits.length !== 10) {
        return 'Indian phone numbers must be exactly 10 digits';
      }
      const phoneRegex = /^[6789]\d{9}$/;
      if (!phoneRegex.test(digits)) {
        return 'Indian phone numbers must start with 6, 7, 8, or 9 and be exactly 10 digits';
      }
    } else if (digits.length > 15) {
      return 'Phone number cannot exceed 15 digits';
    }

    if (primaryPhoneDigits && digits === primaryPhoneDigits) {
      return 'Alternate Phone Number must be different from Phone';
    }

    return '';
  };

  const validatePhoneNumber = (phone: string, countryCode: string) => {
    const error = getPhoneValidationError(phone, countryCode);
    setPhoneError(error);
    return !error;
  };

  const validatePanCard = (panCard: string) => {
    const normalized = normalizePanNumber(panCard);
    if (!normalized) {
      setPanCardError('PAN Card is required');
      return false;
    }
    const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
    if (!panRegex.test(normalized)) {
      setPanCardError('Please enter a valid PAN Card number (e.g., ABCDE1234F)');
      return false;
    }
    setPanCardError('');
    return true;
  };

  const getPanDuplicateValidationError = (
    panCard: string,
    employeeList: EmployeeRecord[] = knownEmployees,
    excludeUserId?: string | number | null
  ): string => {
    const normalized = normalizePanNumber(panCard);
    if (!normalized || !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(normalized)) {
      return '';
    }
    const hasDuplicate = employeeList.some((emp) => {
      if (excludeUserId !== undefined && excludeUserId !== null && String(emp.id) === String(excludeUserId)) {
        return false;
      }
      const existingPan = normalizePanNumber(emp.panCard);
      return Boolean(existingPan) && existingPan === normalized;
    });
    return hasDuplicate ? 'This PAN number is already registered with another employee.' : '';
  };

  const getAadharDuplicateValidationError = (
    aadharCard: string,
    employeeList: EmployeeRecord[] = knownEmployees,
    excludeUserId?: string | number | null
  ): string => {
    const normalized = normalizeAadharNumber(aadharCard);
    if (normalized.length !== 12) {
      return '';
    }
    const hasDuplicate = employeeList.some((emp) => {
      if (excludeUserId !== undefined && excludeUserId !== null && String(emp.id) === String(excludeUserId)) {
        return false;
      }
      const existingAadhar = normalizeAadharNumber(emp.aadharCard);
      return existingAadhar.length === 12 && existingAadhar === normalized;
    });
    return hasDuplicate ? 'This Aadhaar number is already registered with another employee.' : '';
  };

  const getAddressFieldValidationError = (
    field: 'houseNo' | 'street' | 'area' | 'city' | 'pincode' | 'state',
    value: string
  ): string => {
    const trimmed = (value || '').trim();
    const labels: Record<'houseNo' | 'street' | 'area' | 'city' | 'pincode' | 'state', string> = {
      houseNo: 'House No. / Flat No.',
      street: 'House Name / Building Name',
      area: 'Area',
      city: 'City',
      pincode: 'Pincode',
      state: 'State',
    };
    if (!trimmed) {
      return `${labels[field]} is required`;
    }
    if (field === 'pincode' && !/^\d{6}$/.test(trimmed)) {
      return 'Pincode must be 6 digits';
    }
    return '';
  };

  const MIN_JOINING_DATE = '1950-01-01';

  const getLocalTodayString = () => {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const getJoiningDateValidationError = (dateValue: string): string => {
    const trimmed = (dateValue || '').trim();
    if (!trimmed) {
      return 'Joining Date is required';
    }

    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      return 'Please enter a valid Joining Date';
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const parsedDate = new Date(year, month - 1, day);
    if (
      parsedDate.getFullYear() !== year ||
      parsedDate.getMonth() !== month - 1 ||
      parsedDate.getDate() !== day
    ) {
      return 'Please enter a valid Joining Date';
    }

    if (trimmed < MIN_JOINING_DATE) {
      return 'Joining Date must be on or after 01 Jan 1950';
    }

    if (trimmed > getLocalTodayString()) {
      return 'Joining Date cannot be in the future';
    }

    return '';
  };

  const validateJoiningDate = (dateValue: string) => {
    const error = getJoiningDateValidationError(dateValue);
    setJoiningDateError(error);
    return !error;
  };

  const validateAadharCard = (aadharCard: string) => {
    const digits = normalizeAadharNumber(aadharCard);
    if (!digits) {
      setAadharCardError('Aadhar Card is required');
      return false;
    }
    if (digits.length !== 12) {
      setAadharCardError('Please enter a valid Aadhar Card number (e.g., 1234-5678-9012)');
      return false;
    }
    setAadharCardError('');
    return true;
  };

  const formatPhoneNumber = (digits: string, countryCode: string) => {
    if (!digits) return '';
    if (countryCode === '+91') {
      return digits.slice(0, 10);
    } else {
      return digits.slice(0, 15);
    }
  };

  const handlePhoneInput = (
    value: string,
    countryCode: string,
    setError: React.Dispatch<React.SetStateAction<string>> = setPhoneError,
  ) => {
    const digits = value.replace(/[^0-9]/g, '');
    if (countryCode === '+91' && digits.length > 10) {
      setError('Indian phone numbers must be exactly 10 digits');
      return formatPhoneNumber(digits.slice(0, 10), countryCode);
    } else if (digits.length > 15) {
      setError('Phone number cannot exceed 15 digits');
      return formatPhoneNumber(digits.slice(0, 15), countryCode);
    }
    return formatPhoneNumber(digits, countryCode);
  };

  const formatAadharInput = (value: string) => {
    const digitsOnly = value.replace(/[^0-9]/g, '').slice(0, 12);
    const parts = digitsOnly.match(/.{1,4}/g) || [];
    return parts.join('-');
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setImageFile(file);
      setProfilePhotoError('');
      const reader = new FileReader();
      reader.onloadend = () => {
        setImagePreview(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const resetBulkUploadState = () => {
    setBulkData('');
    setBulkFileName('');
    setBulkSummary([]);
    setIsBulkUploading(false);
    if (bulkFileInputRef.current) {
      bulkFileInputRef.current.value = '';
    }
  };

  const handleBulkFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setBulkFileName('');
      return;
    }

    if (!file.name.endsWith('.csv')) {
      toast({
        title: 'Invalid File',
        description: 'Please upload a CSV file.',
        variant: 'destructive',
      });
      e.target.value = '';
      return;
    }

    setBulkFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = event.target?.result;
      if (typeof text === 'string') {
        setBulkData(text);
      }
    };
    reader.readAsText(file);
  };

  const handleCreateEmployee = async () => {
    // Clear any previous duplicate errors
    setPanCardDuplicateError('');
    setAadharCardDuplicateError('');

    const employeeDirectory =
      allEmployees.length > 0 ? knownEmployees : await loadAllEmployeesForValidation();

    // Run field validations so inline required messages display together on submit
    const profilePhotoValidationError = imageFile ? '' : 'Profile photo is required';
    setProfilePhotoError(profilePhotoValidationError);

    const employeeIdValidation = validateEmployeeId(formData.employeeId || '', false, employeeDirectory);
    const employeeIdValidationError = employeeIdValidation.valid ? '' : employeeIdValidation.message;
    setEmployeeIdError(employeeIdValidationError);

    const isNameValid = validateName(formData.name || '');
    const nameValidationError = isNameValid ? '' : 'Name is required';

    const emailValidationError = getEmailValidationError(formData.email || '');
    setEmailError(emailValidationError);

    const roleValidationError = formData.role ? '' : 'Role is required';
    setRoleError(roleValidationError);

    // Validate required department based on role
    const isHROrManager = formData.role === 'hr' || formData.role === 'manager';
    const departmentValidationError =
      formData.role === 'hr'
        ? ''
        : formData.role === 'manager'
          ? (selectedDepartments.length > 0 ? '' : 'Please select at least one department')
          : (formData.department?.trim() ? '' : 'Department is required');
    setDepartmentError(departmentValidationError);

    const parsedManagerId = formData.managerId ? Number(formData.managerId) : NaN;
    const managerIdValidationError =
      formData.managerId && Number.isInteger(parsedManagerId) && parsedManagerId > 0
        ? ''
        : 'Manager is required';
    setManagerIdError(managerIdValidationError);

    const designationValidationError = getDesignationValidationError(formData.designation || '');
    setDesignationError(designationValidationError);

    const joiningDateValidationError = getJoiningDateValidationError(formData.joiningDate || '');
    setJoiningDateError(joiningDateValidationError);

    const normalizedResignationDate = normalizeDateForInput(formData.resignationDate);
    const resignationDateValidationError = normalizedResignationDate ? '' : 'Resignation date is required';
    setResignationDateError(resignationDateValidationError);

    const phoneDigits = formData.phone?.replace(/[^0-9]/g, '') || '';
    const phoneValidationError = getPhoneValidationError(phoneDigits, formData.countryCode || '+91');
    setPhoneError(phoneValidationError);

    const alternatePhoneDigits = formData.alternatePhone?.replace(/[^0-9]/g, '') || '';
    const alternatePhoneValidationError = getAlternatePhoneValidationError(
      alternatePhoneDigits,
      phoneDigits,
      formData.countryCode || '+91',
      true,
    );
    setAlternatePhoneError(alternatePhoneValidationError);

    const nextAddressErrors = {
      houseNo: getAddressFieldValidationError('houseNo', addressFields.houseNo),
      street: getAddressFieldValidationError('street', addressFields.street),
      area: getAddressFieldValidationError('area', addressFields.area),
      city: getAddressFieldValidationError('city', addressFields.city),
      pincode: getAddressFieldValidationError('pincode', addressFields.pincode),
      state: getAddressFieldValidationError('state', addressFields.state),
    };
    setAddressErrors(nextAddressErrors);

    const normalizedPan = normalizePanNumber(formData.panCard);
    const isPanValid = validatePanCard(normalizedPan);
    const panFormatError = !normalizedPan
      ? 'PAN Card is required'
      : !isPanValid
        ? 'Please enter a valid PAN Card number (e.g., ABCDE1234F)'
        : '';
    const panDupError = panFormatError
      ? ''
      : getPanDuplicateValidationError(normalizedPan, employeeDirectory);
    setPanCardDuplicateError(panDupError);

    const formattedAadhar = formatAadharInput(formData.aadharCard || '');
    const isAadharValid = validateAadharCard(formattedAadhar);
    const aadharFormatError = !normalizeAadharNumber(formattedAadhar)
      ? 'Aadhar Card is required'
      : !isAadharValid
        ? 'Please enter a valid Aadhar Card number (e.g., 1234-5678-9012)'
        : '';
    const aadharDupError = aadharFormatError
      ? ''
      : getAadharDuplicateValidationError(formattedAadhar, employeeDirectory);
    setAadharCardDuplicateError(aadharDupError);

    const shiftValidationError = formData.shift ? '' : 'Shift is required';
    setShiftError(shiftValidationError);

    const genderValidationError = formData.gender ? '' : 'Gender is required';
    setGenderError(genderValidationError);

    const employeeTypeValidationError = formData.employeeType ? '' : 'Employee Type is required';
    setEmployeeTypeError(employeeTypeValidationError);

    const orderedValidationErrors: Array<{ focusId: string; scrollId?: string; message: string }> = [
      { focusId: 'create-photo-container', message: profilePhotoValidationError },
      { focusId: 'create-employeeId', message: employeeIdValidationError },
      { focusId: 'create-name', message: nameValidationError },
      { focusId: 'create-email', message: emailValidationError },
      { focusId: 'create-role', message: roleValidationError },
      {
        focusId: formData.role === 'manager' ? 'create-assigned-departments' : 'create-department',
        message: departmentValidationError,
      },
      { focusId: 'create-managerId', message: managerIdValidationError },
      { focusId: 'create-designation', message: designationValidationError },
      { focusId: 'create-joiningDate', message: joiningDateValidationError },
      { focusId: 'create-resignationDate', message: resignationDateValidationError },
      { focusId: 'create-phone', message: phoneValidationError },
      { focusId: 'create-alternatePhone', message: alternatePhoneValidationError },
      { focusId: 'create-houseNo', message: nextAddressErrors.houseNo },
      { focusId: 'create-street', message: nextAddressErrors.street },
      { focusId: 'create-area', message: nextAddressErrors.area },
      { focusId: 'create-city', message: nextAddressErrors.city },
      { focusId: 'create-pincode', message: nextAddressErrors.pincode },
      { focusId: 'create-state', message: nextAddressErrors.state },
      { focusId: 'create-panCard', message: panFormatError || panDupError },
      { focusId: 'create-aadharCard', message: aadharFormatError || aadharDupError },
      { focusId: 'create-shift', message: shiftValidationError },
      { focusId: 'create-male', scrollId: 'create-gender', message: genderValidationError },
      { focusId: 'create-employeeType', message: employeeTypeValidationError },
    ];

    const firstInvalidField = orderedValidationErrors.find((entry) => Boolean(entry.message));
    if (firstInvalidField) {
      focusFormField(firstInvalidField.focusId, firstInvalidField.scrollId);
      toast({
        title: 'Validation Error',
        description: firstInvalidField.message,
        variant: 'destructive',
      });
      return;
    }

    setIsCreating(true);
    try {
      // Handle department assignment based on role
      const departmentValue = isHROrManager
        ? dedupeDepartments(selectedDepartments).join(',')
        : formData.department;

      // Combine address fields
      const fullAddress = [
        addressFields.houseNo.trim(),
        addressFields.street.trim(),
        addressFields.area.trim(),
        addressFields.city.trim(),
        addressFields.pincode.trim(),
        addressFields.state.trim()
      ].filter(Boolean).join(', ');

      const trimmedDesignation = (formData.designation || '').trim();
      const formattedAlternatePhone = alternatePhoneDigits
        ? (formData.countryCode === '+91' ? alternatePhoneDigits : `${formData.countryCode}-${alternatePhoneDigits}`)
        : '';
      const employeeData: EmployeeData = {
        name: formData.name,
        email: formData.email,
        employee_id: formData.employeeId,
        department: departmentValue,
        designation: trimmedDesignation || undefined,
        phone: formData.phone ? (formData.countryCode === '+91' ? formData.phone.replace(/[^0-9]/g, '') : `${formData.countryCode}-${formData.phone.replace(/[^0-9]/g, '')}`) : '',
        alternate_phone: formattedAlternatePhone,
        address: fullAddress,
        role: normalizeRole(formData.role || 'employee'),
        gender: formData.gender,
        resignation_date: `${normalizedResignationDate}T00:00:00`,
        pan_card: normalizedPan,
        aadhar_card: formattedAadhar,
        shift_type: formData.shift,
        employee_type: formData.employeeType,
        manager_id: parsedManagerId,
        company: formData.company,
        branches: formData.branches,
        company_id: formData.companyId,
        branch_id: formData.branchId,
        joining_date: formData.joiningDate,
        profile_photo: imageFile || undefined
      };

      const newEmployee = await apiService.createEmployee(employeeData);
      const mappedNewEmployee = mapEmployeeData(newEmployee);
      saveStoredAlternatePhone(mappedNewEmployee.id, formData.employeeId, formattedAlternatePhone);
      if (formattedAlternatePhone && !mappedNewEmployee.alternatePhone) {
        mappedNewEmployee.alternatePhone = formattedAlternatePhone;
      }
      setEmployees([...employees, mappedNewEmployee]);
      setAllEmployees((prev) => mergeUniqueEmployees([prev, [mappedNewEmployee]]));
      setIsCreateDialogOpen(false);
      resetForm();
      fetchEmployees();
      fetchStats();
      toast({
        title: 'Success',
        description: 'Employee created successfully'
      });
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : 'Failed to create employee. Please try again.';
      const detail = sanitizeSensitiveErrorText(typeof rawMessage === 'object' ? JSON.stringify(rawMessage) : String(rawMessage));
      console.error('Failed to create employee:', detail);

      // Try to handle specific validation errors first
      const isSpecificError = handleApiValidationError(detail, 'create');

      if (isSpecificError) {
        toast({
          title: 'Validation Error',
          description: 'Please check the highlighted field for errors and correct it.',
          variant: 'destructive'
        });
      } else {
        const friendlyMessage = formatDuplicateErrorMessage(
          detail,
          formData.employeeId,
          formData.email
        );
        toast({
          title: 'Error',
          description: friendlyMessage,
          variant: 'destructive'
        });
      }
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateEmployee = async () => {
    if (!selectedEmployee) return;

    // Clear any previous duplicate errors
    setPanCardDuplicateError('');
    setAadharCardDuplicateError('');

    // Run field validations so inline required messages display together on submit
    const isNameValid = validateName(formData.name || '');
    const emailValidationError = getEmailValidationError(formData.email || '');
    setEmailError(emailValidationError);
    const phoneDigits = formData.phone?.replace(/[^0-9]/g, '') || '';
    const phoneValidationError = getPhoneValidationError(phoneDigits, formData.countryCode || '+91');
    setPhoneError(phoneValidationError);
    const alternatePhoneDigits = formData.alternatePhone?.replace(/[^0-9]/g, '') || '';
    const alternatePhoneValidationError = getAlternatePhoneValidationError(
      alternatePhoneDigits,
      phoneDigits,
      formData.countryCode || '+91',
    );
    setAlternatePhoneError(alternatePhoneValidationError);
    const joiningDateValidationError = getJoiningDateValidationError(formData.joiningDate || '');
    setJoiningDateError(joiningDateValidationError);
    const designationValidationError = getDesignationValidationError(formData.designation || '');
    setDesignationError(designationValidationError);
    const isPanValid = validatePanCard(formData.panCard || '');
    const isAadharValid = validateAadharCard(formData.aadharCard || '');

    // Validate required fields based on role
    const isHROrManager = formData.role === 'hr' || formData.role === 'manager';
    // For HR, department is now optional
    const departmentValid = formData.role === 'hr' ? true : (formData.role === 'manager' ? selectedDepartments.length > 0 : formData.department);

    if (!isNameValid || !formData.email?.trim() || !formData.employeeId || !departmentValid || !formData.designation?.trim() || !phoneDigits || !formData.panCard || !formData.aadharCard || !formData.shift) {
      toast({
        title: 'Error',
        description: formData.role === 'manager'
          ? 'Please fill in all required fields and select at least one department'
          : 'Please fill in all required fields',
        variant: 'destructive'
      });
      return;
    }

    if (joiningDateValidationError) {
      document.getElementById('edit-joiningDate')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('edit-joiningDate')?.focus();
      toast({
        title: 'Validation Error',
        description: joiningDateValidationError,
        variant: 'destructive'
      });
      return;
    }

    // Validate Employee ID format
    const employeeIdValidation = validateEmployeeId(formData.employeeId, true);
    if (!employeeIdValidation.valid) {
      toast({
        title: 'Error',
        description: employeeIdValidation.message,
        variant: 'destructive'
      });
      return;
    }

    if (emailValidationError) {
      toast({
        title: 'Error',
        description: emailValidationError,
        variant: 'destructive'
      });
      return;
    }

    if (joiningDateValidationError) {
      toast({
        title: 'Error',
        description: joiningDateValidationError,
        variant: 'destructive'
      });
      return;
    }

    if (phoneValidationError) {
      toast({
        title: 'Error',
        description: phoneValidationError,
        variant: 'destructive'
      });
      return;
    }

    if (alternatePhoneValidationError) {
      document.getElementById('edit-alternatePhone')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('edit-alternatePhone')?.focus();
      toast({
        title: 'Error',
        description: alternatePhoneValidationError,
        variant: 'destructive'
      });
      return;
    }

    if (designationValidationError) {
      document.getElementById('edit-designation')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('edit-designation')?.focus();
      toast({
        title: 'Validation Error',
        description: designationValidationError,
        variant: 'destructive'
      });
      return;
    }

    if (!isPanValid) {
      toast({
        title: 'Error',
        description: panCardError || 'Please enter a valid PAN Card number (e.g., ABCDE1234F)',
        variant: 'destructive'
      });
      return;
    }

    if (!isAadharValid) {
      toast({
        title: 'Error',
        description: aadharCardError || 'Please enter a valid Aadhar Card number (e.g., 1234-5678-9012)',
        variant: 'destructive'
      });
      return;
    }

    setIsUpdating(true);
    try {
      // Try multiple ways to get user_id for maximum compatibility
      const userIdToUpdate = selectedEmployee?.id
        || formData.id
        || (selectedEmployee as any)?.userId
        || (selectedEmployee as any)?.user_id
        || (formData as any)?.userId
        || (formData as any)?.user_id
        || '';

      // Validate that we have a user_id
      if (!userIdToUpdate) {
        toast({
          title: 'Error',
          description: 'Unable to identify employee. Missing user ID.',
          variant: 'destructive'
        });
        setIsUpdating(false);
        return;
      }

      // Handle department assignment based on role
      const isHROrManager = formData.role === 'hr' || formData.role === 'manager';
      const departmentValue = isHROrManager
        ? dedupeDepartments(selectedDepartments).join(',')
        : formData.department;

      // Combine address fields
      const fullAddress = [
        addressFields.houseNo,
        addressFields.street,
        addressFields.area,
        addressFields.city,
        addressFields.pincode,
        addressFields.state
      ].filter(Boolean).join(', ');

      const trimmedDesignation = (formData.designation || '').trim();
      const formattedAlternatePhone = alternatePhoneDigits
        ? (formData.countryCode === '+91' ? alternatePhoneDigits : `${formData.countryCode}-${alternatePhoneDigits}`)
        : '';
      const employeeData: EmployeeData = {
        name: formData.name,
        email: formData.email,
        employee_id: formData.employeeId,
        department: departmentValue,
        designation: trimmedDesignation || undefined,
        phone: formData.phone ? (formData.countryCode === '+91' ? formData.phone.replace(/[^0-9]/g, '') : `${formData.countryCode}-${formData.phone.replace(/[^0-9]/g, '')}`) : '',
        alternate_phone: formattedAlternatePhone || undefined,
        address: fullAddress,
        role: normalizeRole(formData.role || 'employee'),
        gender: formData.gender,
        resignation_date: formData.resignationDate || undefined,
        pan_card: formData.panCard,
        aadhar_card: formData.aadharCard,
        shift_type: formData.shift,
        employee_type: formData.employeeType,
        company: formData.company,
        branches: formData.branches,
        company_id: formData.companyId,
        branch_id: formData.branchId,
        joining_date: formData.joiningDate,
        profile_photo: imageFile || formData.profilePhoto || (imagePreview === '' ? '' : undefined), // Pass the file or removal signal
        is_verified: true,
        created_at: formData.createdAt || new Date().toISOString(),
        is_active: (formData.status || 'active') === 'active',
        status: formData.status || 'active'
      };

      // Call API with user_id instead of employee_id
      const updatedEmployee = await apiService.updateEmployee(userIdToUpdate, employeeData);
      saveStoredAlternatePhone(userIdToUpdate, formData.employeeId, formattedAlternatePhone);
      const mappedUpdatedBase = mapEmployeeData(updatedEmployee);
      const mappedUpdated: EmployeeRecord = {
        ...mappedUpdatedBase,
        joiningDate: mappedUpdatedBase.joiningDate || normalizeDateForInput(formData.joiningDate),
        alternatePhone: formattedAlternatePhone || mappedUpdatedBase.alternatePhone || '',
      };

      // Update the employee in the list using the id field
      setEmployees(employees.map(emp => emp.id === userIdToUpdate ? mappedUpdated : emp));
      if (viewEmployee?.id === userIdToUpdate) {
        setViewEmployee(mappedUpdated);
      }
      setIsEditDialogOpen(false);
      resetForm();
      fetchEmployees();
      fetchStats();
      toast({
        title: 'Success',
        description: 'Employee updated successfully'
      });
    } catch (error) {
      console.error('Failed to update employee:', error);
      const rawMessage = error instanceof Error ? error.message : 'Failed to update employee. Please try again.';
      const detail = typeof rawMessage === 'object' ? JSON.stringify(rawMessage) : String(rawMessage);

      // Try to handle specific validation errors first
      const isSpecificError = handleApiValidationError(detail);

      if (isSpecificError) {
        // Show a toast notification as well for better visibility
        toast({
          title: 'Validation Error',
          description: 'Please check the form for errors and correct them.',
          variant: 'destructive'
        });
      } else {
        // If not a specific validation error, show general error message
        toast({
          title: 'Error',
          description: detail,
          variant: 'destructive'
        });
      }
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteEmployee = async (userId: string) => {
    setIsDeleting(userId);
    try {
      // Call delete API with user_id
      await apiService.deleteEmployee(userId);

      // Remove employee from list using user_id (id field)
      setEmployees(prev => prev.filter(emp => emp.id !== userId));
      fetchEmployees();
      fetchStats();

      toast({
        title: 'Success',
        description: 'Employee deleted successfully'
      });
    } catch (error) {
      console.error('Failed to delete employee:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to delete employee',
        variant: 'destructive'
      });
    } finally {
      setIsDeleting(null);
      setIsDeleteDialogOpen(false);
    }
  };

  const handleToggleStatus = async (employeeId: string) => {
    const employee = employees.find(emp => emp.employeeId === employeeId);
    if (!employee) return;

    const newStatus = employee.status === 'active' ? 'inactive' : 'active';
    const isActive = newStatus === 'active';

    try {
      // Call API to update status
      const updatedEmployee = await apiService.updateEmployeeStatus(employee.id.toString(), isActive);
      const mappedUpdated = mapEmployeeData(updatedEmployee);

      // Update local state
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === employee.id ? mappedUpdated : emp
        )
      );
      fetchEmployees();
      fetchStats();

      toast({
        title: 'Success',
        description: `Employee ${newStatus === 'active' ? 'activated' : 'deactivated'} successfully`
      });
    } catch (error) {
      console.error('Failed to update employee status:', error);
      toast({
        title: 'Error',
        description: error instanceof Error ? error.message : 'Failed to update employee status',
        variant: 'destructive'
      });
    }
  };

  const handleBulkStatusChange = async (targetStatus: 'active' | 'inactive') => {
    if (selectedEmployeeIds.length === 0) return;
    setIsBulkUpdating(true);
    let successCount = 0;
    let failCount = 0;
    const updatedEmployees = [...employees];
    for (const empId of selectedEmployeeIds) {
      const employee = employees.find(emp => emp.employeeId === empId);
      if (!employee) continue;
      if (employee.status === targetStatus) { successCount++; continue; }
      try {
        const updatedEmployee = await apiService.updateEmployeeStatus(employee.id.toString(), targetStatus === 'active');
        const mappedUpdated = mapEmployeeData(updatedEmployee);
        const idx = updatedEmployees.findIndex(e => e.id === employee.id);
        if (idx !== -1) updatedEmployees[idx] = mappedUpdated;
        successCount++;
      } catch {
        failCount++;
      }
    }
    setEmployees(updatedEmployees);
    setSelectedEmployeeIds([]);
    setIsBulkUpdating(false);
    fetchEmployees();
    fetchStats();
    toast({
      title: 'Bulk Update Complete',
      description: `${successCount} employee(s) ${targetStatus === 'active' ? 'activated' : 'deactivated'}${failCount > 0 ? `, ${failCount} failed` : ''}`
    });
  };

  const openViewDialog = (employee: EmployeeRecord) => {
    setViewEmployee(employee);
    setIsViewDialogOpen(true);
  };

  const bulkSuccessCount = bulkSummary.filter((item) => item.status === 'success').length;
  const bulkFailedCount = bulkSummary.length - bulkSuccessCount;

  const handleBulkUpload = async () => {
    if (!bulkData.trim()) {
      toast({
        title: 'No Data',
        description: 'Please paste CSV data or upload a CSV file before importing.',
        variant: 'destructive',
      });
      return;
    }

    const lines = bulkData
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      toast({
        title: 'Invalid CSV',
        description: 'CSV must include a header row and at least one data row.',
        variant: 'destructive',
      });
      return;
    }

    const headers = parseCSVLine(lines[0]);
    if (!headers.length) {
      toast({
        title: 'Invalid CSV',
        description: 'Unable to read CSV headers. Please check the file format.',
        variant: 'destructive',
      });
      return;
    }

    const parsedRows = lines.slice(1).map((line, index) => {
      const values = parseCSVLine(line);
      const rowObject: Record<string, string> = {};
      headers.forEach((header, headerIndex) => {
        rowObject[normalizeHeader(header)] = values[headerIndex] ?? '';
      });
      return {
        rowNumber: index + 2,
        data: rowObject,
      };
    });

    setIsBulkUploading(true);
    setBulkSummary([]);

    const summary: BulkUploadResult[] = [];
    const createdEmployees: EmployeeRecord[] = [];
    const existingEmployeeIds = new Set(
      employees.map((emp) => emp.employeeId?.toLowerCase()).filter(Boolean) as string[]
    );
    const existingEmails = new Set(
      employees.map((emp) => emp.email?.toLowerCase()).filter(Boolean) as string[]
    );
    const batchEmployeeIds = new Set<string>();
    const batchEmails = new Set<string>();

    for (const row of parsedRows) {
      const data = row.data;
      const employeeId = (data.employeeid || `EMP${Date.now()}${row.rowNumber}`).trim().toUpperCase();
      const employeeIdKey = employeeId.toLowerCase();
      const name = (data.name || '').trim().replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
      const email = (data.email || '').trim();
      const emailKey = email.toLowerCase();
      const department = (data.department || '').trim().replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
      const role = normalizeRole(data.role);
      const designation = (data.designation || '').trim().replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
      const address = (data.address || '').trim();
      const joiningDate = data.joiningdate || new Date().toISOString().split('T')[0];
      const status = data.status || 'active';
      const gender = (data.gender || '').trim();
      const employeeType = normalizeEmployeeType(data.employeetype);
      const resignationDate = data.resignationdate || '';
      const panCard = (data.pancard || '').toUpperCase().trim();
      const aadharCard = (data.aadharcard || '').trim();
      const shift = normalizeShift(data.shift);
      const company = (data.company || '').trim();
      const branches = (data.branches || '').trim();
      const phoneValue = data.phone || '';
      const csvCountryCode = data.countrycode || '';
      const { countryCode, digits } = parsePhoneValue(phoneValue, csvCountryCode);
      const phoneDigits = digits;
      const phoneFormatted = phoneDigits ? (countryCode === '+91' ? phoneDigits : `${countryCode}-${phoneDigits}`) : '';

      const errors: string[] = [];

      // REQUIRED FIELDS - All fields except Designation and ResignationDate are mandatory
      if (!name) errors.push('Name is required');
      if (!email) errors.push('Email is required');
      if (email && !isValidEmail(email)) errors.push('Email format is invalid');
      // Department - required for most roles, optional for HR
      if (!department && role !== 'hr') {
        errors.push('Department is required');
      }
      if (!role) errors.push('Role is required');
      if (!gender) errors.push('Gender is required');
      if (!employeeType) errors.push('EmployeeType is required (contract or permanent)');
      if (!data.joiningdate) errors.push('JoiningDate is required');
      if (!data.status) errors.push('Status is required (active or inactive)');

      // Phone - required
      if (!phoneDigits) {
        errors.push('Phone is required');
      } else if (!isValidPhone(phoneDigits, countryCode)) {
        errors.push('Phone number format is invalid');
      }

      // Address - required
      if (!address) errors.push('Address is required');

      // PAN Card - required and must be valid format
      if (!panCard) {
        errors.push('PANCard is required');
      } else if (!isValidPan(panCard.toUpperCase())) {
        errors.push('PAN card format is invalid (must be like ABCDE1234F)');
      }

      // Aadhar Card - required and must be valid format
      if (!aadharCard) {
        errors.push('AadharCard is required');
      } else if (!isValidAadhar(aadharCard)) {
        errors.push('Aadhar card format is invalid (must be like 1234-5678-9012)');
      }

      // Shift - required and must be valid value
      if (!shift) {
        errors.push('Shift is required (general, morning, afternoon, night, or rotational)');
      } else if (!['general', 'morning', 'afternoon', 'night', 'rotational'].includes(shift.toLowerCase())) {
        errors.push('Shift must be general, morning, afternoon, night, or rotational');
      }

      // EmployeeType - required and must be valid value
      if (employeeType && !['contract', 'permanent'].includes(employeeType.toLowerCase())) {
        errors.push('Employee type must be contract or permanent');
      }

      // Check for duplicates
      if (employeeId && (existingEmployeeIds.has(employeeIdKey) || batchEmployeeIds.has(employeeIdKey))) {
        errors.push('Duplicate employee ID found');
      }
      if (email && (existingEmails.has(emailKey) || batchEmails.has(emailKey))) {
        errors.push('Duplicate email found');
      }

      if (errors.length > 0) {
        summary.push({
          row: row.rowNumber,
          employeeId,
          name: name || '-',
          status: 'failed',
          message: errors.join('; '),
        });
        continue;
      }

      const employeePayload: EmployeeData = {
        name,
        email,
        employee_id: employeeId,
        department,
        designation: designation || undefined,
        phone: phoneFormatted || undefined,
        address: address || undefined,
        role,
        gender: gender || undefined,
        resignation_date: resignationDate || undefined,
        pan_card: panCard || undefined,
        aadhar_card: aadharCard || undefined,
        shift_type: shift || undefined,
        employee_type: employeeType || undefined,
        company: company || undefined,
        branches: branches || undefined,
        joining_date: data.joiningdate || undefined,
      };

      try {
        const createdEmployee = await apiService.createEmployee(employeePayload);
        const mappedEmployee = mapEmployeeData(createdEmployee);

        createdEmployees.push(mappedEmployee);
        summary.push({
          row: row.rowNumber,
          employeeId: mappedEmployee.employeeId,
          name: mappedEmployee.name,
          status: 'success',
        });
        existingEmployeeIds.add(employeeIdKey);
        existingEmails.add(emailKey);
        batchEmployeeIds.add(employeeIdKey);
        batchEmails.add(emailKey);
      } catch (error: any) {
        const rawMessage = error?.message || 'Failed to create employee';
        const friendly = formatDuplicateErrorMessage(rawMessage, employeeId, email);
        summary.push({
          row: row.rowNumber,
          employeeId,
          name: name || '-',
          status: 'failed',
          message: friendly,
        });
      }
    }

    if (createdEmployees.length > 0) {
      setEmployees((prev) => [...prev, ...createdEmployees]);
      fetchEmployees();
      fetchStats();
    }

    setBulkSummary(summary);
    setIsBulkUploading(false);

    const successCount = summary.filter((item) => item.status === 'success').length;
    const failedCount = summary.length - successCount;

    if (successCount > 0 && failedCount === 0) {
      toast({
        title: 'Bulk Import Successful',
        description: `${successCount} employee${successCount === 1 ? '' : 's'} imported successfully.`,
        variant: 'success',
      });
      resetBulkUploadState();
      setIsBulkUploadOpen(false);
    } else if (successCount > 0 && failedCount > 0) {
      toast({
        title: 'Bulk Import Partial Success',
        description: `${successCount} succeeded, ${failedCount} failed. See details below.`,
        variant: 'warning',
      });
    } else if (successCount === 0 && failedCount > 0) {
      toast({
        title: 'Bulk Import Failed',
        description: `${successCount} succeeded, ${failedCount} failed. See details below.`,
        variant: 'destructive',
      });
    } else {
      toast({
        title: 'No Employees Imported',
        description: `${successCount} succeeded, ${failedCount} failed. No employee records were imported.`,
        variant: 'default',
      });
    }
  };

  // Export employees
  const performExport = async () => {
    if (!exportType) return;

    setIsExporting(true);
    setIsExportDialogOpen(false);

    try {
      const branchId = localStorage.getItem('branchId');
      const companyId = localStorage.getItem('companyId');

      // Normalize status to is_active string for reliable URL query param
      let isActiveFilter: string | undefined = undefined;
      if (exportFilters.status === 'active') {
        isActiveFilter = 'true';
      } else if (exportFilters.status === 'inactive') {
        isActiveFilter = 'false';
      }

      const filtersWithScope = {
        department: exportFilters.department !== 'all' ? exportFilters.department : undefined,
        role: exportFilters.role !== 'all' ? exportFilters.role : undefined,
        is_active: isActiveFilter,
        branch_id: branchId || undefined,
        company_id: companyId || undefined
      };

      let blob: Blob | null = null;
      const canTryBackendExport =
        exportFilters.status !== 'ex-employee' && exportFilters.status !== 'new-joinee';

      if (canTryBackendExport) {
        try {
          const backendBlob = exportType === 'csv'
            ? await apiService.exportEmployeesCSV(filtersWithScope)
            : await apiService.exportEmployeesPDF(filtersWithScope);

          const blobType = (backendBlob?.type || '').toLowerCase();
          if (
            backendBlob &&
            backendBlob.size > 0 &&
            !blobType.includes('application/json') &&
            !blobType.includes('text/html')
          ) {
            blob = backendBlob;
          }
        } catch (backendError: unknown) {
          const status =
            backendError && typeof backendError === 'object' && 'status' in backendError
              ? Number((backendError as { status?: unknown }).status)
              : undefined;
          const backendMsg = backendError instanceof Error ? backendError.message : '';
          if (status === 401 || backendMsg.includes('Cannot connect to backend server')) {
            throw backendError;
          }
          console.warn('Backend employee export failed, falling back to filtered directory export:', backendError);
        }
      }

      if (!blob) {
        const parsedBranchId = branchId && !Number.isNaN(Number(branchId)) ? Number(branchId) : undefined;
        const parsedCompanyId = companyId && !Number.isNaN(Number(companyId)) ? Number(companyId) : undefined;
        const isActiveParam =
          exportFilters.status === 'active'
            ? 'true'
            : exportFilters.status === 'inactive'
              ? 'false'
              : exportFilters.status === 'ex-employee'
                ? 'ex-employee'
                : 'all';

        const rawEmployees = await apiService.getEmployees({
          is_active: isActiveParam,
          branch_id: parsedBranchId,
          company_id: parsedCompanyId,
        });
        const mappedEmployees = Array.isArray(rawEmployees)
          ? rawEmployees.map(mapEmployeeData).filter(Boolean)
          : [];
        const exportRecords = mappedEmployees.filter((emp) =>
          matchesEmployeeDirectoryFilters(emp, {
            department: exportFilters.department,
            role: exportFilters.role,
            status: exportFilters.status,
          }),
        );

        if (exportRecords.length === 0) {
          toast({
            title: 'No Data to Export',
            description: 'No employees match the selected filters.',
          });
          return;
        }

        blob = exportType === 'csv'
          ? buildEmployeeExportCSVBlob(exportRecords)
          : buildEmployeeExportPDFBlob(exportRecords, exportFilters);
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `employees_${new Date().toISOString().split('T')[0]}.${exportType}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      toast({
        title: 'Success',
        description: `Employee data exported as ${exportType.toUpperCase()} successfully`
      });
    } catch (error) {
      console.error(`Failed to export ${exportType}:`, error);
      const fallbackMsg = `Failed to export ${exportType.toUpperCase()}`;
      const description =
        error instanceof Error && error.message && error.message !== '[object Object]'
          ? error.message
          : typeof error === 'string' && error.trim()
            ? error
            : fallbackMsg;
      toast({
        title: 'Error',
        description,
        variant: 'destructive'
      });
    } finally {
      setIsExporting(false);
      setExportType(null);
    }
  };

  // Download CSV Template
  const handleStartChat = async (employee: EmployeeRecord) => {
    try {
      const chat = await createChat('individual', [employee.id.toString()]);
      navigate(`/${user?.role}/chat/${chat.id}`);
    } catch (error) {
      console.error('Failed to start chat:', error);
      toast({
        title: 'Error',
        description: 'Failed to start chat with this employee',
        variant: 'destructive'
      });
    }
  };

  const downloadCSVTemplate = () => {
    const headers = [
      'EmployeeID',
      'Name',
      'Email',
      'Department',
      'Role',
      'Designation',
      'Phone',
      'Address',
      'JoiningDate',
      'Status',
      'Gender',
      'EmployeeType',
      'ResignationDate',
      'PANCard',
      'AadharCard',
      'Shift'
    ];

    const sampleData = [
      'EMP001',
      'John Doe',
      'john.doe@example.com',
      'Engineering',
      'Employee',
      'Software Engineer',
      '+91-98765-43210',
      '123 Main St, City',
      '2024-01-15',
      'active',
      'male',
      'permanent',
      '',
      'ABCDE1234F',
      '1234-5678-9012',
      'general'
    ];

    const csvContent = [
      headers.join(','),
      sampleData.join(',')
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'employee_bulk_upload_template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    toast({
      title: 'Template Downloaded',
      description: 'CSV template has been downloaded successfully'
    });
  };

  const clearValidationErrors = () => {
    setProfilePhotoError('');
    setEmployeeIdError('');
    setNameError('');
    setRoleError('');
    setDepartmentError('');
    setManagerIdError('');
    setPhoneError('');
    setAlternatePhoneError('');
    setEmailError('');
    setJoiningDateError('');
    setResignationDateError('');
    setGenderError('');
    setDesignationError('');
    setShiftError('');
    setEmployeeTypeError('');
    setAddressErrors({
      houseNo: '',
      street: '',
      area: '',
      city: '',
      pincode: '',
      state: '',
    });
    setPanCardError('');
    setAadharCardError('');
    setPanCardDuplicateError('');
    setAadharCardDuplicateError('');
  };

  const handleApiValidationError = (errorMessage: string, mode: 'create' | 'edit' = 'edit') => {
    // Clear previous errors
    clearValidationErrors();
    const lower = errorMessage.toLowerCase();
    const idPrefix = mode === 'create' ? 'create' : 'edit';
    const hasDuplicateCue =
      lower.includes('already') ||
      lower.includes('duplicate') ||
      lower.includes('exist') ||
      lower.includes('registered') ||
      lower.includes('unique');

    if (hasDuplicateCue && (lower.includes('aadhar') || lower.includes('aadhaar'))) {
      setAadharCardDuplicateError('This Aadhaar number is already registered with another employee.');
      if (mode === 'create') focusFormField(`${idPrefix}-aadharCard`);
      return true;
    }

    if (hasDuplicateCue && (/\bpan\b/.test(lower) || lower.includes('pan_card') || lower.includes('pan card'))) {
      setPanCardDuplicateError('This PAN number is already registered with another employee.');
      if (mode === 'create') focusFormField(`${idPrefix}-panCard`);
      return true;
    }

    if (hasDuplicateCue && lower.includes('phone')) {
      setPhoneError('Phone number already exists. Please enter a unique phone number.');
      if (mode === 'create') focusFormField(`${idPrefix}-phone`);
      return true;
    }

    if (hasDuplicateCue && lower.includes('email')) {
      setEmailError('Email already exists. Please enter a unique email address.');
      if (mode === 'create') focusFormField(`${idPrefix}-email`);
      return true;
    }

    if (hasDuplicateCue && (lower.includes('employee_id') || lower.includes('employee id'))) {
      setEmployeeIdError('Employee ID already exists. Please choose a unique ID.');
      if (mode === 'create') focusFormField(`${idPrefix}-employeeId`);
      return true;
    }

    if (mode === 'create' && (lower.includes('alternate_phone') || lower.includes('alternate phone'))) {
      setAlternatePhoneError(errorMessage);
      focusFormField('create-alternatePhone');
      return true;
    }

    if (mode === 'create' && (lower.includes('manager_id') || lower.includes('manager id') || lower.includes('manager'))) {
      setManagerIdError(errorMessage);
      focusFormField('create-managerId');
      return true;
    }

    if (mode === 'create' && (lower.includes('resignation_date') || lower.includes('resignation date'))) {
      setResignationDateError(errorMessage);
      focusFormField('create-resignationDate');
      return true;
    }

    if (mode === 'create' && (lower.includes('profile_photo') || lower.includes('profile photo'))) {
      setProfilePhotoError(errorMessage);
      focusFormField('create-photo-container');
      return true;
    }

    return false; // Return false if no specific validation error was handled
  };

  const resetForm = () => {
    setFormData({
      name: '',
      email: '',
      employeeId: '',
      department: '',
      role: 'employee',
      designation: '',
      phone: '',
      alternatePhone: '',
      address: '',
      joiningDate: getLocalTodayString(),
      status: 'active',
      resignationDate: undefined,
      gender: undefined,
      employeeType: undefined,
      countryCode: '+91',
      managerId: '',
      panCard: '',
      aadharCard: '',
      shift: undefined,
      company: '',
      branches: '',
      companyId: undefined,
      branchId: undefined
    });
    setSelectedDepartments([]);
    setAddressFields({
      houseNo: '',
      street: '',
      area: '',
      city: '',
      pincode: '',
      state: ''
    });
    setImageFile(null);
    setImagePreview('');
    setSelectedEmployee(null);
    clearValidationErrors();
  };

  const openCreateDialog = () => {
    resetForm();
    setIsCreateDialogOpen(true);
    void loadAllEmployeesForValidation();
    if (managers.length === 0 && !isManagersLoading) {
      void loadManagers();
    }
  };

  const openEditDialog = async (employee: EmployeeRecord) => {
    console.log('=== OPEN EDIT DIALOG ===');
    console.log('Original employee data:', employee);

    // Identify user_id for fetching
    const empForId = employee as unknown as Record<string, unknown>;
    const userIdToFetch = String(empForId['id'] ?? empForId['user_id'] ?? empForId['userId'] ?? '');

    const populateForm = (emp: any) => {
      setSelectedEmployee(emp);
      const data = emp as unknown as Record<string, unknown>;

      const id = String(data['id'] ?? data['user_id'] ?? data['userId'] ?? '');
      const employeeId = String(data['employeeId'] ?? data['employee_id'] ?? '');
      const name = String(data['name'] ?? '');
      const email = String(data['email'] ?? '');
      const department = String(data['department'] ?? '');
      const role = getInternalRole(String(data['role'] ?? ''));
      const designation = String(data['designation'] ?? '');
      const address = String(data['address'] ?? '');

      const joiningDate = normalizeDateForInput(data['joiningDate'] ?? data['joining_date']);

      let status = 'active';
      const rawStatus = (data['isActive'] ?? data['is_active'] ?? data['status']);

      if (rawStatus !== undefined && rawStatus !== null) {
        const s = String(rawStatus).toLowerCase().trim();
        if (s === 'active' || s === 'true' || rawStatus === true) {
          status = 'active';
        } else if (s === 'inactive' || s === 'false' || rawStatus === false) {
          status = 'inactive';
        } else {
          status = s; // Fallback for other potential status values
        }
      }
      const resignationDate = data['resignationDate'] ?? data['resignation_date'] ?? '';
      const gender = String(data['gender'] ?? '');
      const employeeType = String(data['employeeType'] ?? data['employee_type'] ?? '');
      const panCard = String(data['panCard'] ?? data['pan_card'] ?? '');
      const aadharCard = String(data['aadharCard'] ?? data['aadhar_card'] ?? '');
      const shift = String(data['shift'] ?? data['shiftType'] ?? data['shift_type'] ?? '');
      const company = String(data['company'] ?? '');
      const branches = String(data['branches'] ?? '');
      const companyId = data['companyId'] ?? data['company_id'];
      const branchId = data['branchId'] ?? data['branch_id'];

      let photoUrl = String(data['photoUrl'] ?? data['photo_url'] ?? data['profilePhoto'] ?? data['profile_photo'] ?? '');
      if (photoUrl && !photoUrl.startsWith('http')) {
        photoUrl = `${import.meta.env.VITE_API_BASE_URL || 'https://api-testing.staffly.space'}/${photoUrl}`;
      }

      const rawPhone = String(data['phone'] ?? '');
      let countryCode = String(data['countryCode'] ?? '+91');
      let phone = '';

      if (rawPhone.includes('-')) {
        const parts = rawPhone.split('-');
        countryCode = parts[0] || countryCode;
        phone = parts.slice(1).join('-');
      } else if (rawPhone.startsWith('+')) {
        const m = rawPhone.match(/^(\+\d{1,3})(?:[\s-]?)(.*)$/);
        if (m) {
          countryCode = m[1];
          phone = m[2] || '';
        } else {
          phone = rawPhone;
        }
      } else {
        phone = rawPhone;
      }

      const rawAlternatePhone = String(
        data['alternatePhone'] ??
        data['alternate_phone'] ??
        data['alternate_phone_number'] ??
        data['alt_phone'] ??
        data['secondary_phone'] ??
        getStoredAlternatePhone(id, employeeId),
      );
      const alternatePhone = rawAlternatePhone
        ? formatPhoneNumber(rawAlternatePhone.replace(/^\+\d{1,3}[-\s]?/, '').replace(/[^0-9]/g, ''), countryCode)
        : '';

      const isTargetActuallyHR = role.toLowerCase() === 'hr';
      const isHROrManager = role.toLowerCase() === 'hr' || role.toLowerCase() === 'manager';
      const departmentList = isHROrManager && department
        ? dedupeDepartments(
          department
            .split(',')
            .map((d) => {
              const trimmed = d.trim();
              return (
                departments.find((existing) => existing.toLowerCase() === trimmed.toLowerCase()) ||
                trimmed
              );
            })
            .filter((d) => isTargetActuallyHR || d.toLowerCase() !== 'hr'),
        )
        : [];
      const addressParts = address.split(',').map(part => part.trim());
      const parsedAddress = {
        houseNo: addressParts[0] || '',
        street: addressParts[1] || '',
        area: addressParts[2] || '',
        city: addressParts[3] || '',
        pincode: addressParts[4] || '',
        state: addressParts[5] || ''
      };

      setFormData({
        id,
        employeeId,
        name,
        email,
        department: isHROrManager ? '' : (department.toLowerCase() === 'hr' ? '' : department),
        role,
        designation,
        address,
        joiningDate,
        status: status as any,
        resignationDate: resignationDate as any,
        gender: gender as any,
        employeeType: employeeType as any,
        panCard,
        aadharCard,
        shift: shift as ShiftType,
        company,
        branches,
        countryCode,
        phone: formatPhoneNumber(phone.replace(/[^0-9]/g, ''), countryCode),
        alternatePhone,
        photoUrl
      });

      setSelectedDepartments(departmentList);
      setAddressFields(parsedAddress);
      setImagePreview(photoUrl);
      clearValidationErrors();
      validateJoiningDate(joiningDate);
      setIsEditDialogOpen(true);
    };

    if (!userIdToFetch) {
      populateForm(employee);
      return;
    }

    try {
      toast({
        title: 'Loading details',
        description: 'Fetching latest employee information...',
      });

      const rawData = await apiService.getEmployeeById(userIdToFetch);
      const fullData = mapEmployeeData(rawData);
      populateForm(fullData);
    } catch (error) {
      console.error('Fetch failed:', error);
      toast({
        title: 'Limited Data',
        description: 'Could not fetch latest details. Using existing information.',
        variant: 'destructive'
      });
      populateForm(employee);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCreateEmployee();
    }
  };

  const handleEditKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleUpdateEmployee();
    }
  };

  return (
    <div className="w-full space-y-6">
      {/* Modern Header Section */}
      <div className="bg-gradient-to-r from-slate-50 to-gray-100 dark:from-slate-900 dark:to-gray-800 rounded-2xl p-6 shadow-sm border-2 border-[#000000]">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="h-14 w-14 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg">
              <Users className="h-7 w-7 text-white" />
            </div>
            <div>
              <h1 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "30px", fontWeight: "bold" }}>Employee Management</h1>
              <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Manage your team members efficiently</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                // Normalize selectedRole to lowercase to match export dialog Select values
                const normalizedRole = selectedRole === 'all' ? 'all' : selectedRole.toLowerCase().replace('teamlead', 'team_lead');
                setExportFilters(prev => ({
                  ...prev,
                  department: selectedDepartment,
                  role: normalizedRole,
                  status: selectedStatus
                }));
                setIsExportDialogOpen(true);
              }}
              variant="outline"
              className="group gap-2 border-transparent text-white bg-blue-600 hover:bg-blue-700 hover:text-white shadow-sm hover:shadow-lg transition-all"
            >

              <Download className="h-4 w-4 transition-colors group-hover:text-white" />
              Export
            </Button>
            <Dialog
              open={isBulkUploadOpen}
              onOpenChange={(open) => {
                setIsBulkUploadOpen(open);
                if (!open) {
                  resetBulkUploadState();
                }
              }}
            >
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  className="group gap-2 border-transparent text-white bg-blue-600 hover:bg-blue-700 hover:text-white shadow-sm hover:shadow-lg transition-all"
                >
                  <Upload className="h-4 w-4 transition-colors group-hover:text-white" />
                  Bulk Upload
                </Button>
              </DialogTrigger>
              <DialogContent className="w-[90vw] max-w-4xl max-h-[90vh] overflow-hidden flex flex-col bg-white border-0 shadow-2xl rounded-2xl">
                <DialogHeader className="px-6 pt-6 pb-4 border-b border-gray-100 bg-gradient-to-r from-emerald-50 to-teal-50">
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg">
                      <FileSpreadsheet className="h-6 w-6 text-white" />
                    </div>
                    <div>
                      <DialogTitle className="text-2xl font-bold text-gray-900">Bulk Upload Employees</DialogTitle>
                      <DialogDescription className="text-gray-600 mt-1">Import multiple employees at once using CSV format</DialogDescription>
                    </div>
                  </div>
                </DialogHeader>
                <div className="space-y-5 overflow-y-auto px-6 py-5" style={{ maxHeight: 'calc(90vh - 200px)' }}>
                  {/* Format Info Card */}
                  <div className="bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100 rounded-xl p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="h-8 w-8 rounded-lg bg-blue-500 flex items-center justify-center flex-shrink-0 mt-0.5">
                        <FileText className="h-4 w-4 text-white" />
                      </div>
                      <div className="flex-1">
                        <p className="font-semibold text-gray-900 text-sm">CSV Format Guide</p>
                        <div className="text-sm text-gray-700 mt-2 space-y-1.5">
                          <div className="flex items-start gap-2">
                            <span className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-red-500 text-white text-xs font-bold flex-shrink-0 mt-0.5">*</span>
                            <span><strong>Required:</strong> EmployeeID, Name, Email, Department, Role, Phone, Address, JoiningDate, Status, Gender, EmployeeType, PANCard, AadharCard, Shift</span>
                          </div>
                          <div className="flex items-start gap-2">
                            <span className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-gray-300 text-white text-xs font-bold flex-shrink-0 mt-0.5">○</span>
                            <span><strong>Optional:</strong> Designation, ResignationDate</span>
                          </div>
                        </div>
                        <div className="mt-3 p-3 bg-white rounded-lg border border-blue-200">
                          <p className="text-xs text-blue-700 flex items-start gap-2">
                            <span className="text-lg leading-none">💡</span>
                            <span><strong>Pro Tip:</strong> Leave optional fields empty if not available. Only invalid data will be rejected.</span>
                          </p>
                        </div>
                      </div>
                      <Button
                        onClick={downloadCSVTemplate}
                        variant="outline"
                        className="gap-2 border-green-300 text-green-700 bg-green-50 hover:bg-green-100 hover:border-green-400 shadow-sm flex-shrink-0 font-medium"
                      >
                        <Download className="h-4 w-4" />
                        Template
                      </Button>
                    </div>
                  </div>

                  {/* File Upload Section */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="h-6 w-6 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white text-sm font-bold">1</div>
                      <Label htmlFor="bulk-file" className="font-semibold text-gray-900">Upload CSV File</Label>
                    </div>
                    <div className="relative border-2 border-dashed border-gray-300 hover:border-purple-400 rounded-xl p-3 transition-colors bg-gray-50 hover:bg-purple-50 flex items-center justify-center">
                      <label
                        htmlFor="bulk-file"
                        className="cursor-pointer flex items-center justify-between w-full"
                      >
                        <span className="bg-white border border-gray-400 rounded-md px-5 py-1.5 text-sm">
                          Choose File
                        </span>

                        <span className="ml-2 text-sm text-gray-700">
                          {bulkFileName || "No file chosen"}
                        </span>
                      </label>

                      <Input
                        id="bulk-file"
                        type="file"
                        accept=".csv"
                        onChange={handleBulkFileChange}
                        ref={bulkFileInputRef}
                        className="hidden"
                      />
                    </div>
                    {bulkFileName && (
                      <div className="flex items-center gap-2 p-3 bg-green-50 border border-green-200 rounded-lg">
                        <div className="h-5 w-5 rounded-full bg-green-500 flex items-center justify-center text-white text-xs">✓</div>
                        <p className="text-sm text-green-700 font-medium">{bulkFileName}</p>
                      </div>
                    )}
                  </div>

                  {/* Paste Data Section */}
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <div className="h-6 w-6 rounded-full bg-gradient-to-br from-orange-500 to-red-500 flex items-center justify-center text-white text-sm font-bold">2</div>
                      <Label htmlFor="bulk-textarea" className="font-semibold text-gray-900">Or Paste CSV Data</Label>
                    </div>
                    <Textarea
                      id="bulk-textarea"
                      placeholder="Paste your CSV data here (EmployeeID,Name,Email,Department,...)"
                      value={bulkData}
                      onChange={(e) => setBulkData(e.target.value)}
                      rows={8}
                      className="border-2 border-gray-200 hover:border-orange-300 focus:border-orange-400 rounded-xl resize-none transition-colors bg-gray-50 focus:bg-white"
                    />
                  </div>

                  {/* Import Summary */}
                  {bulkSummary.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <div className="h-6 w-6 rounded-full bg-gradient-to-br from-indigo-500 to-blue-500 flex items-center justify-center text-white text-sm font-bold">3</div>
                        <p className="font-semibold text-gray-900">Import Results</p>
                      </div>
                      <div className="border-2 border-gray-200 rounded-xl overflow-hidden bg-white">
                        <div className="bg-gradient-to-r from-gray-50 to-gray-100 px-4 py-3 border-b border-gray-200 flex items-center justify-between">
                          <div>
                            <p className="font-semibold text-gray-900 text-sm">Summary</p>
                            <p className="text-xs text-gray-600 mt-0.5">
                              {bulkSuccessCount} succeeded • {bulkFailedCount} failed
                            </p>
                          </div>
                          <div className="flex gap-2">
                            <Badge className="bg-gradient-to-r from-green-500 to-emerald-600 text-white border-0 shadow-md">
                              ✓ {bulkSuccessCount}
                            </Badge>
                            <Badge className="bg-gradient-to-r from-red-500 to-rose-600 text-white border-0 shadow-md">
                              ✕ {bulkFailedCount}
                            </Badge>
                          </div>
                        </div>
                        <div className="max-h-72 overflow-y-auto overflow-x-auto">
                          <Table className="w-full">
                            <TableHeader className="bg-gray-50 sticky top-0 z-10">
                              <TableRow className="border-b border-gray-200 hover:bg-gray-50">
                                <TableHead className="w-12 text-gray-700 font-semibold whitespace-nowrap">#</TableHead>
                                <TableHead className="w-28 text-gray-700 font-semibold whitespace-nowrap">Employee ID</TableHead>
                                <TableHead className="w-36 text-gray-700 font-semibold whitespace-nowrap">Name</TableHead>
                                <TableHead className="w-28 text-gray-700 font-semibold whitespace-nowrap">Status</TableHead>
                                <TableHead className="min-w-[260px] text-gray-700 font-semibold">Details</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {bulkSummary.map((item) => (
                                <TableRow key={`${item.row}-${item.employeeId}`} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                                  <TableCell className="text-gray-600 text-sm align-top whitespace-nowrap">{item.row}</TableCell>
                                  <TableCell className="font-semibold text-gray-900 align-top whitespace-nowrap">{item.employeeId}</TableCell>
                                  <TableCell className="text-gray-700 align-top whitespace-normal break-words">{item.name || '-'}</TableCell>
                                  <TableCell className="align-top whitespace-nowrap">
                                    <Badge
                                      className={
                                        item.status === 'success'
                                          ? 'bg-gradient-to-r from-green-500 to-emerald-600 text-white border-0 shadow-sm'
                                          : 'bg-gradient-to-r from-red-500 to-rose-600 text-white border-0 shadow-sm'
                                      }
                                    >
                                      {item.status === 'success' ? '✓ Imported' : '✕ Failed'}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="text-xs text-gray-700 min-w-[260px] whitespace-normal break-words [overflow-wrap:anywhere] align-top leading-relaxed">
                                    {item.message || '-'}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <DialogFooter className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex flex-row !justify-start gap-3">
                  <Button
                    variant="outline"
                    onClick={() => setIsBulkUploadOpen(false)}
                    className="border-gray-300 text-gray-700 hover:bg-gray-100 font-medium">
                    Cancel
                  </Button>
                  <Button
                    onClick={handleBulkUpload}
                    className="gap-2 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white shadow-lg font-medium"
                    disabled={isBulkUploading}>
                    {isBulkUploading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Importing...
                      </>
                    ) : (
                      <>
                        <FileSpreadsheet className="h-4 w-4" />
                        Import Employees
                      </>
                    )}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <SummaryCard
          title="Total Employees"
          value={overallStats.total}
          icon={Users}
          iconColor="text-blue-600"
          iconBg="bg-blue-50"
          onClick={() => {
            setSelectedStatus('all');
            setSearchQuery('');
          }}
        />
        <SummaryCard
          title="Active Users"
          value={overallStats.active}
          icon={UserCheck}
          iconColor="text-green-600"
          iconBg="bg-green-50"
          onClick={() => {
            setSelectedStatus('active');
            setSearchQuery('');
          }}
        />
        <SummaryCard
          title="Inactive Users"
          value={overallStats.inactive}
          icon={UserX}
          iconColor="text-red-600"
          iconBg="bg-red-50"
          onClick={() => {
            setSelectedStatus('inactive');
            setSearchQuery('');
          }}
        />
        <SummaryCard
          title="Ex-Employees"
          value={overallStats.exEmployee}
          icon={UserX}
          iconColor="text-orange-600"
          iconBg="bg-orange-50"
          onClick={() => {
            setSelectedStatus('ex-employee');
            setSearchQuery('');
          }}
        />
        <SummaryCard
          title="New Joiners"
          value={overallStats.newJoiners}
          icon={UserPlus}
          iconColor="text-pink-600"
          iconBg="bg-pink-50"
          onClick={() => {
            setSelectedStatus('new-joinee');
            setSearchQuery('');
          }}
        />
      </div>

      {/* Main Content Card */}
      <Card className="border-2 border-[#000000] shadow-lg rounded-2xl overflow-hidden bg-white dark:bg-slate-900">
        <CardHeader className="border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Employee Directory</CardTitle>
              {selectedEmployeeIds.length > 0 && (
                <span className="text-sm bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 rounded-full px-3 py-0.5 font-medium text-blue-700 dark:text-blue-300">
                  {selectedEmployeeIds.length} selected
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedEmployeeIds.length > 0 && (
                <>
                  <Button
                    size="sm"
                    onClick={() => handleBulkStatusChange('active')}
                    disabled={isBulkUpdating}
                    className="gap-1.5 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-600 hover:to-green-700 text-white shadow-sm font-medium h-9 px-3" style={{ fontSize: "14px" }}
                  >
                    {isBulkUpdating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                    Bulk Activate
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => handleBulkStatusChange('inactive')}
                    disabled={isBulkUpdating}
                    className="gap-1.5 bg-gradient-to-r from-gray-500 to-slate-600 hover:from-gray-600 hover:to-slate-700 text-white shadow-sm font-medium h-9 px-3" style={{ fontSize: "14px" }}
                  >
                    {isBulkUpdating ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3" />}
                    Bulk Deactivate
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelectedEmployeeIds([])}
                    className="h-9 w-9 p-0 text-muted-foreground hover:text-red-500 border border-gray-200 dark:border-gray-700 rounded-lg"
                    title="Clear selection"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              <Dialog
                open={isCreateDialogOpen}
                onOpenChange={(open) => {
                  setIsCreateDialogOpen(open);
                  if (!open) {
                    setIsDeptPopoverOpen(false);
                    setDeptSearchValue('');
                  }
                }}
              >
                <DialogTrigger asChild>
                  <Button onClick={openCreateDialog} className="gap-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 shadow-md">
                    <Plus className="h-4 w-4" />
                    Add User
                  </Button>
                </DialogTrigger>
                <DialogContent className="w-[95vw] max-w-[500px] max-h-[90vh] border-2 border-[#000000] shadow-2xl flex flex-col overflow-hidden p-0 gap-0">
                  <DialogHeader className="w-full p-0 m-0 !pr-14 border-b-2 border-gray-500 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-950 dark:to-indigo-950 rounded-t-xl flex-shrink-0">
                    <div className="flex items-center gap-3 translate-y-0 translate-x-0">
                      <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg shrink-0">
                        <Plus className="h-6 w-6 text-white" />
                      </div>
                      <div className="min-w-0">
                        <DialogTitle className="text-2xl font-bold">Create New Employee</DialogTitle>
                        <DialogDescription className="mt-1">Fill in the required fields marked with *</DialogDescription>
                      </div>
                    </div>
                  </DialogHeader>
                  <div className="space-y-4 overflow-y-auto overflow-x-hidden flex-1 min-h-0 min-w-0 !px-6 !py-4" onKeyDown={handleKeyDown}>
                    <div
                      id="create-photo-container"
                      tabIndex={-1}
                      className="flex flex-col items-center gap-3 focus:outline-none"
                    >
                      <div
                        className="relative w-28 h-28 cursor-pointer group"
                        onClick={() => createFileInputRef.current?.click()}
                      >
                        {imagePreview ? (
                          <>
                            <img
                              src={imagePreview}
                              alt="Preview"
                              className="w-full h-full object-cover rounded-full border-4 border-blue-200 shadow-lg group-hover:shadow-xl transition-shadow"
                            />
                            <Button
                              size="sm"
                              variant="destructive"
                              className="absolute -top-2 -right-2 h-7 w-7 rounded-full shadow-lg hover:shadow-xl"
                              onClick={(e) => {
                                e.stopPropagation();
                                setImageFile(null);
                                setImagePreview('');
                                if (createFileInputRef.current) {
                                  createFileInputRef.current.value = '';
                                }
                                setProfilePhotoError('Profile photo is required');
                              }}
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          <div
                            className={cn(
                              "w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50 rounded-full border-4 border-dashed hover:bg-blue-100 transition-all shadow-md group-hover:shadow-lg",
                              profilePhotoError
                                ? "border-red-500 hover:border-red-600"
                                : "border-blue-300 hover:border-blue-500"
                            )}
                          >
                            <Upload className="h-8 w-8 text-blue-500 mb-1" />
                            <span className="text-xs font-semibold text-blue-600">Add Photo</span>
                          </div>
                        )}
                        <Input
                          id="create-photo"
                          type="file"
                          accept="image/*"
                          onChange={handleImageChange}
                          className="hidden"
                          ref={createFileInputRef}
                        />
                      </div>
                      <p className="text-sm text-center text-slate-600 dark:text-slate-400">
                        Click to upload employee photo <span className="text-red-500">*</span>
                      </p>
                      {profilePhotoError && (
                        <p className="text-red-500 text-sm text-center -mt-1">{profilePhotoError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-employeeId">Employee ID <span className="text-red-500">*</span> <span className="text-xs text-gray-500">(Uppercase & Numbers only)</span></Label>
                      <Input
                        id="create-employeeId"
                        value={formData.employeeId || ''}
                        onChange={(e) => {
                          // Convert to uppercase and remove all non-alphanumeric characters
                          const value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                          setFormData((prev) => ({ ...prev, employeeId: value }));
                          const result = validateEmployeeId(value, false);
                          setEmployeeIdError(result.valid ? '' : result.message);
                        }}
                        onBlur={() => {
                          const result = validateEmployeeId(formData.employeeId || '', false);
                          setEmployeeIdError(result.valid ? '' : result.message);
                        }}
                        required
                        aria-invalid={Boolean(employeeIdError)}
                        className={`mt-1 ${employeeIdError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., EMP001"
                      />
                      {employeeIdError && (
                        <p className="text-red-500 text-sm mt-1">{employeeIdError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-name">Name <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-name"
                        value={formData.name || ''}
                        onChange={(e) => {
                          // Only allow alphabetic characters and spaces
                          const value = e.target.value.replace(/[^a-zA-Z\s]/g, '');
                          setFormData((prev) => ({ ...prev, name: value }));
                          validateName(value);
                        }}
                        onBlur={() => validateName(formData.name || '')}
                        required
                        aria-invalid={Boolean(nameError)}
                        className={`mt-1 ${nameError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., John Doe"
                      />
                      {nameError && (
                        <p className="text-red-500 text-sm mt-1">{nameError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-email">Email <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-email"
                        type="email"
                        value={formData.email || ''}
                        onChange={(e) => {
                          const email = e.target.value;
                          setFormData((prev) => ({ ...prev, email }));
                          validateEmail(email);
                        }}
                        onBlur={() => validateEmail(formData.email || '')}
                        required
                        aria-invalid={Boolean(emailError)}
                        className={`mt-1 ${emailError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder='e.g., xyz@gmail.com'
                      />
                      {emailError && (
                        <p className="text-red-500 text-sm mt-1">{emailError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-role">Role <span className="text-red-500">*</span></Label>
                      <Select
                        value={formData.role || 'employee'}
                        onValueChange={(value) => {
                          const roleValue = value as UserRole;
                          // Auto-set designation based on role if designation is currently empty
                          let newDesignation = formData.designation || '';
                          if (!newDesignation) {
                            if (roleValue === 'hr') {
                              newDesignation = 'HR';
                            } else if (roleValue === 'manager') {
                              newDesignation = 'Manager';
                            }
                          }

                          // Clear HR department if role is not HR
                          let currentDept = formData.department || '';
                          if (roleValue !== 'hr' && currentDept.toLowerCase() === 'hr') {
                            currentDept = '';
                          }

                          let currentSelectedDepts = [...selectedDepartments];
                          if (roleValue !== 'hr') {
                            currentSelectedDepts = currentSelectedDepts.filter(d => d.toLowerCase() !== 'hr');
                          }

                          // If switching TO manager, migrate single department TO multi-select list
                          if (roleValue === 'manager' && currentDept && currentSelectedDepts.length === 0) {
                            currentSelectedDepts = [currentDept];
                          }

                          // If switching FROM hr/manager, migrate first selected department TO single select
                          if (roleValue !== 'hr' && roleValue !== 'manager' && currentSelectedDepts.length > 0) {
                            currentDept = currentSelectedDepts[0];
                          }

                          const dedupedDepts = dedupeDepartments(currentSelectedDepts);
                          // Update states
                          setSelectedDepartments(dedupedDepts);
                          setFormData(prev => ({
                            ...prev,
                            role: roleValue,
                            designation: newDesignation,
                            department: currentDept
                          }));
                          setRoleError('');
                          if (designationError && newDesignation) {
                            setDesignationError(getDesignationValidationError(newDesignation));
                          }
                          if (roleValue === 'hr' || (roleValue === 'manager' ? dedupedDepts.length > 0 : Boolean(currentDept.trim()))) {
                            setDepartmentError('');
                          }
                        }}
                      >
                        <SelectTrigger
                          id="create-role"
                          aria-invalid={Boolean(roleError)}
                          className={cn(
                            "mt-1 w-full min-w-0 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate",
                            roleError && "border-red-500 focus:ring-red-500"
                          )}
                        >
                          {formData.role ? (
                            <span>
                              {formData.role === 'admin' && 'Admin'}
                              {formData.role === 'hr' && 'HR'}
                              {formData.role === 'manager' && 'Manager'}
                              {formData.role === 'team_lead' && 'TeamLead'}
                              {formData.role === 'employee' && 'Employee'}
                            </span>
                          ) : (
                            <SelectValue placeholder="Select Role" />
                          )}
                        </SelectTrigger>
                        <SelectContent>
                          {user?.role !== 'admin' && user?.role !== 'hr' && (
                            <SelectItem value="admin">Admin</SelectItem>
                          )}
                          {user?.role === 'admin' && (
                            <SelectItem value="hr">HR</SelectItem>
                          )}
                          <SelectItem value="manager">Manager</SelectItem>
                          <SelectItem value="team_lead">TeamLead</SelectItem>
                          <SelectItem value="employee">Employee</SelectItem>
                        </SelectContent>
                      </Select>
                      {roleError && (
                        <p className="text-red-500 text-sm mt-1">{roleError}</p>
                      )}
                    </div>

                    {/* Single Department Selection / Create Department */}
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor="create-department" className="block">
                        {isHROrManager ? "Primary Department (Optional)" : <>Department <span className="text-red-500">*</span></>}
                      </Label>
                      <div ref={createDeptDropdownRef} className="relative w-full min-w-0">
                        <Button
                          id="create-department"
                          type="button"
                          variant="outline"
                          role="combobox"
                          aria-expanded={isDeptPopoverOpen}
                          aria-invalid={!isHROrManager && Boolean(departmentError)}
                          onClick={() => setIsDeptPopoverOpen((prev) => !prev)}
                          className={cn(
                            "w-full min-w-0 justify-between h-10 px-3 font-normal overflow-hidden",
                            !isHROrManager && departmentError && "border-red-500 focus-visible:ring-red-500"
                          )}
                          disabled={isCreatingDepartment}
                        >
                          <span className="truncate flex-1 min-w-0 text-left">
                            {formData.department
                              ? departments.find((d) => d.toLowerCase() === formData.department?.toLowerCase()) || formData.department
                              : "Select or type department"}
                          </span>
                          {isCreatingDepartment ? (
                            <Loader2 className="ml-2 h-4 w-4 shrink-0 animate-spin opacity-50" />
                          ) : (
                            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                          )}
                        </Button>
                        {isDeptPopoverOpen && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-30 w-full min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-popover text-popover-foreground shadow-lg overflow-hidden">
                            <Command className="w-full min-w-0">
                              <CommandInput
                                placeholder="Search department..."
                                value={deptSearchValue}
                                onValueChange={(val) => setDeptSearchValue(val.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))}
                              />
                              <CommandList className="max-h-[220px] overflow-y-auto overflow-x-hidden">
                                {deptSearchValue.trim().length > 0 &&
                                  !departments.some(d => d.toLowerCase() === deptSearchValue.toLowerCase()) &&
                                  (deptSearchValue.toLowerCase() !== 'hr' || isHR) && (
                                    <CommandGroup heading="New Department">
                                      <CommandItem
                                        value={deptSearchValue}
                                        onSelect={() => handleCreateDepartment(deptSearchValue)}
                                        className="cursor-pointer text-blue-600 font-medium w-full min-w-0"
                                      >
                                        <Plus className="mr-2 h-4 w-4 shrink-0" />
                                        <span className="truncate flex-1 min-w-0 block">
                                          Create "{deptSearchValue}"
                                        </span>
                                      </CommandItem>
                                    </CommandGroup>
                                  )}
                                <CommandEmpty className="py-4 text-center text-sm text-muted-foreground">
                                  {deptSearchValue.trim().length === 0 ? "No departments available." : "No matching departments found."}
                                </CommandEmpty>
                                <CommandGroup heading="Existing Departments">
                                  {visibleDepartments.map((dept) => (
                                    <CommandItem
                                      key={dept}
                                      value={dept}
                                      onSelect={() => {
                                        setFormData((prev) => ({ ...prev, department: dept }));
                                        setDepartmentError('');
                                        if (isHROrManager) {
                                          setSelectedDepartments((prev) => dedupeDepartments([...prev, dept]));
                                        }
                                        setIsDeptPopoverOpen(false);
                                        setDeptSearchValue('');
                                      }}
                                      className="cursor-pointer w-full min-w-0"
                                    >
                                      <Check
                                        className={cn(
                                          "mr-2 h-4 w-4 shrink-0",
                                          formData.department?.toLowerCase() === dept.toLowerCase() ? "opacity-100" : "opacity-0"
                                        )}
                                      />
                                      <span className="truncate flex-1 min-w-0 block">
                                        {dept}
                                      </span>
                                    </CommandItem>
                                  ))}
                                </CommandGroup>
                              </CommandList>
                            </Command>
                          </div>
                        )}
                      </div>
                      {!isHROrManager && departmentError && (
                        <p className="text-red-500 text-sm mt-1">{departmentError}</p>
                      )}
                      {departments.length === 0 && (
                        <p className="text-sm text-amber-600 mt-1">
                          ⚠️ No departments available. Please go to Department Management to create departments first.
                        </p>
                      )}
                    </div>

                    {/* Multiple Department Selection for Manager or HR */}
                    {isHROrManager && (
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label>Assigned Departments {isManager && <span className="text-red-500">*</span>}</Label>
                          {visibleDepartments.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const allSelected = visibleDepartments.every((d) =>
                                  hasDepartment(selectedDepartments, d),
                                );
                                if (allSelected) {
                                  setSelectedDepartments([]);
                                  if (isManager) {
                                    setDepartmentError('Please select at least one department');
                                  }
                                } else {
                                  setSelectedDepartments(dedupeDepartments(visibleDepartments));
                                  setDepartmentError('');
                                }
                              }}
                              className="text-xs text-blue-600 hover:text-blue-800 font-medium shrink-0"
                            >
                              {visibleDepartments.every((d) => hasDepartment(selectedDepartments, d))
                                ? 'Deselect All'
                                : 'Select All'}
                            </button>
                          )}
                        </div>
                        <div
                          id="create-assigned-departments"
                          tabIndex={-1}
                          className={cn(
                            "mt-2 space-y-2 max-h-32 w-full min-w-0 overflow-y-auto overflow-x-hidden border rounded-md p-2.5 bg-white dark:bg-slate-950",
                            isManager && departmentError && "border-red-500"
                          )}
                        >
                          {visibleDepartments.length === 0 ? (
                            <p className="text-sm text-muted-foreground">No departments available</p>
                          ) : (
                            visibleDepartments.map((dept) => (
                              <div key={dept} className="flex items-start space-x-2 w-full min-w-0">
                                <input
                                  type="checkbox"
                                  id={`dept-${dept}`}
                                  checked={hasDepartment(selectedDepartments, dept)}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedDepartments((prev) => dedupeDepartments([...prev, dept]));
                                      setDepartmentError('');
                                    } else {
                                      setSelectedDepartments((prev) => {
                                        const next = removeDepartment(prev, dept);
                                        if (isManager && next.length === 0) {
                                          setDepartmentError('Please select at least one department');
                                        }
                                        return next;
                                      });
                                    }
                                  }}
                                  className="mt-1 rounded border-gray-300 shrink-0"
                                />
                                <Label htmlFor={`dept-${dept}`} className="flex-1 min-w-0 text-sm font-normal leading-snug break-words [overflow-wrap:anywhere] cursor-pointer">
                                  {dept}
                                </Label>
                              </div>
                            ))
                          )}
                        </div>
                        {isManager && departmentError && (
                          <p className="text-red-500 text-sm mt-1">{departmentError}</p>
                        )}
                        {selectedDepartments.length > 0 && (
                          <p className="text-xs text-muted-foreground mt-1 break-words [overflow-wrap:anywhere]">
                            Selected:{' '}
                            {visibleDepartments.length > 0 &&
                              visibleDepartments.every((d) => hasDepartment(selectedDepartments, d))
                              ? 'All Departments'
                              : dedupeDepartments(selectedDepartments).join(', ')}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Reporting Manager Field - Mandatory */}
                    <div>
                      <Label htmlFor="create-managerId">
                        Manager <span className="text-red-500">*</span>
                      </Label>
                      <Select
                        value={formData.managerId || ''}
                        onValueChange={(value) => {
                          setFormData((prev) => ({ ...prev, managerId: value }));
                          setManagerIdError('');
                        }}
                        disabled={isManagersLoading}
                      >
                        <SelectTrigger
                          id="create-managerId"
                          aria-invalid={Boolean(managerIdError)}
                          className={cn(
                            "mt-1 w-full min-w-0 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate",
                            managerIdError && "border-red-500 focus:ring-red-500"
                          )}
                        >
                          <SelectValue
                            placeholder={
                              isManagersLoading
                                ? 'Loading managers...'
                                : 'Select Manager'
                            }
                          />
                        </SelectTrigger>
                        <SelectContent>
                          {managers.length === 0 ? (
                            <div className="px-2 py-2 text-sm text-muted-foreground">
                              {managerLoadError || 'No managers available'}
                            </div>
                          ) : (
                            managers.map((mgr) => (
                              <SelectItem key={mgr.id} value={mgr.id}>
                                {mgr.name}
                              </SelectItem>
                            ))
                          )}
                        </SelectContent>
                      </Select>
                      {managerIdError && (
                        <p className="text-red-500 text-sm mt-1">{managerIdError}</p>
                      )}
                    </div>

                    {/* Designation Field - Mandatory */}
                    <div>
                      <Label htmlFor="create-designation">
                        Designation <span className="text-red-500">*</span>
                      </Label>
                      <Input
                        id="create-designation"
                        value={formData.designation || ''}
                        onChange={(e) => {
                          const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                          setFormData((prev) => ({ ...prev, designation: value }));
                          setDesignationError(getDesignationValidationError(value));
                        }}
                        onBlur={() => setDesignationError(getDesignationValidationError(formData.designation || ''))}
                        required
                        aria-invalid={Boolean(designationError)}
                        className={`mt-1 ${designationError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., Software Engineer"
                      />
                      {designationError && (
                        <p className="text-red-500 text-sm mt-1">{designationError}</p>
                      )}
                    </div>


                    <div>
                      <Label htmlFor="create-joiningDate">Joining Date <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-joiningDate"
                        type="date"
                        min={MIN_JOINING_DATE}
                        max={getLocalTodayString()}
                        value={formData.joiningDate || ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          setFormData((prev) => ({ ...prev, joiningDate: value }));
                          validateJoiningDate(value);
                        }}
                        onBlur={() => validateJoiningDate(formData.joiningDate || '')}
                        required
                        aria-invalid={Boolean(joiningDateError)}
                        className={`mt-1 ${joiningDateError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                      />
                      {joiningDateError && (
                        <p className="text-red-500 text-sm mt-1">{joiningDateError}</p>
                      )}
                    </div>

                    <div id="create-resignationDate" tabIndex={-1} className="focus:outline-none">
                      <Label>
                        Resignation Date <span className="text-red-500">*</span>
                      </Label>
                      <DatePicker
                        date={parseLocalDate(formData.resignationDate)}
                        onDateChange={(selectedDate) => {
                          const formatted = selectedDate ? format(selectedDate, 'yyyy-MM-dd') : undefined;
                          setFormData((prev) => ({ ...prev, resignationDate: formatted }));
                          setResignationDateError(formatted ? '' : 'Resignation date is required');
                        }}
                        placeholder="Select resignation date"
                        className={cn(
                          "mt-1 h-10 rounded-md border border-input bg-background px-3 py-2 text-sm font-normal shadow-none hover:bg-accent/30",
                          resignationDateError && "border-red-500 focus-visible:ring-red-500"
                        )}
                      />
                      {resignationDateError && (
                        <p className="text-red-500 text-sm mt-1">{resignationDateError}</p>
                      )}
                    </div>

                    <div>
                      <Label htmlFor="create-phone">Phone <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-phone"
                        value={formData.phone || ''}
                        onChange={(e) => {
                          const phone = handlePhoneInput(e.target.value, formData.countryCode || '+91');
                          setFormData((prev) => ({ ...prev, phone }));
                          const primaryDigits = phone.replace(/[^0-9]/g, '');
                          validatePhoneNumber(primaryDigits, formData.countryCode || '+91');
                          if (formData.alternatePhone) {
                            setAlternatePhoneError(
                              getAlternatePhoneValidationError(
                                formData.alternatePhone.replace(/[^0-9]/g, ''),
                                primaryDigits,
                                formData.countryCode || '+91',
                                true,
                              ),
                            );
                          }
                        }}
                        onBlur={() => validatePhoneNumber((formData.phone || '').replace(/[^0-9]/g, ''), formData.countryCode || '+91')}
                        required
                        aria-invalid={Boolean(phoneError)}
                        className={`mt-1 ${phoneError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder='e.g., 9876543210'
                      />
                      {phoneError && (
                        <p className="text-red-500 text-sm mt-1">{phoneError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-alternatePhone">Alternate Phone Number <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-alternatePhone"
                        value={formData.alternatePhone || ''}
                        onChange={(e) => {
                          const altPhone = handlePhoneInput(e.target.value, formData.countryCode || '+91', setAlternatePhoneError);
                          setFormData((prev) => ({ ...prev, alternatePhone: altPhone }));
                          const primaryDigits = (formData.phone || '').replace(/[^0-9]/g, '');
                          setAlternatePhoneError(
                            getAlternatePhoneValidationError(
                              altPhone.replace(/[^0-9]/g, ''),
                              primaryDigits,
                              formData.countryCode || '+91',
                              true,
                            ),
                          );
                        }}
                        onBlur={() => {
                          const primaryDigits = (formData.phone || '').replace(/[^0-9]/g, '');
                          setAlternatePhoneError(
                            getAlternatePhoneValidationError(
                              (formData.alternatePhone || '').replace(/[^0-9]/g, ''),
                              primaryDigits,
                              formData.countryCode || '+91',
                              true,
                            ),
                          );
                        }}
                        required
                        aria-invalid={Boolean(alternatePhoneError)}
                        className={`mt-1 ${alternatePhoneError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., 9876543211"
                      />
                      {alternatePhoneError && (
                        <p className="text-red-500 text-sm mt-1">{alternatePhoneError}</p>
                      )}
                    </div>
                    <div className="space-y-2 min-w-0">
                      <Label>Address <span className="text-red-500">*</span></Label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
                        <div className="min-w-0">
                          <Label htmlFor="create-houseNo" className="text-xs block">House No. / Flat No. <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-houseNo"
                            value={addressFields.houseNo || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                              setAddressFields((prev) => ({ ...prev, houseNo: value }));
                              setAddressErrors((prev) => ({ ...prev, houseNo: getAddressFieldValidationError('houseNo', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, houseNo: getAddressFieldValidationError('houseNo', addressFields.houseNo) }))}
                            required
                            aria-invalid={Boolean(addressErrors.houseNo)}
                            className={`mt-1 text-sm w-full ${addressErrors.houseNo ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., 123"
                          />
                          {addressErrors.houseNo && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.houseNo}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="create-street" className="text-xs block">House Name / Building Name <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-street"
                            value={addressFields.street || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                              setAddressFields((prev) => ({ ...prev, street: value }));
                              setAddressErrors((prev) => ({ ...prev, street: getAddressFieldValidationError('street', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, street: getAddressFieldValidationError('street', addressFields.street) }))}
                            required
                            aria-invalid={Boolean(addressErrors.street)}
                            className={`mt-1 text-sm w-full ${addressErrors.street ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., Galaxy Tower"
                          />
                          {addressErrors.street && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.street}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="create-area" className="text-xs block">Area <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-area"
                            value={addressFields.area || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                              setAddressFields((prev) => ({ ...prev, area: value }));
                              setAddressErrors((prev) => ({ ...prev, area: getAddressFieldValidationError('area', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, area: getAddressFieldValidationError('area', addressFields.area) }))}
                            required
                            aria-invalid={Boolean(addressErrors.area)}
                            className={`mt-1 text-sm w-full ${addressErrors.area ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., Downtown"
                          />
                          {addressErrors.area && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.area}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="create-city" className="text-xs block">City <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-city"
                            value={addressFields.city || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                              setAddressFields((prev) => ({ ...prev, city: value }));
                              setAddressErrors((prev) => ({ ...prev, city: getAddressFieldValidationError('city', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, city: getAddressFieldValidationError('city', addressFields.city) }))}
                            required
                            aria-invalid={Boolean(addressErrors.city)}
                            className={`mt-1 text-sm w-full ${addressErrors.city ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., Mumbai"
                          />
                          {addressErrors.city && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.city}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="create-pincode" className="text-xs block">Pincode <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-pincode"
                            value={addressFields.pincode || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^0-9]/g, '').slice(0, 6);
                              setAddressFields((prev) => ({ ...prev, pincode: value }));
                              setAddressErrors((prev) => ({ ...prev, pincode: getAddressFieldValidationError('pincode', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, pincode: getAddressFieldValidationError('pincode', addressFields.pincode) }))}
                            required
                            aria-invalid={Boolean(addressErrors.pincode)}
                            className={`mt-1 text-sm w-full ${addressErrors.pincode ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., 400001"
                            maxLength={6}
                          />
                          {addressErrors.pincode && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.pincode}</p>
                          )}
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="create-state" className="text-xs block">State <span className="text-red-500">*</span></Label>
                          <Input
                            id="create-state"
                            value={addressFields.state || ''}
                            onChange={(e) => {
                              const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                              setAddressFields((prev) => ({ ...prev, state: value }));
                              setAddressErrors((prev) => ({ ...prev, state: getAddressFieldValidationError('state', value) }));
                            }}
                            onBlur={() => setAddressErrors((prev) => ({ ...prev, state: getAddressFieldValidationError('state', addressFields.state) }))}
                            required
                            aria-invalid={Boolean(addressErrors.state)}
                            className={`mt-1 text-sm w-full ${addressErrors.state ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                            placeholder="e.g., Maharashtra"
                          />
                          {addressErrors.state && (
                            <p className="text-red-500 text-xs mt-1">{addressErrors.state}</p>
                          )}
                        </div>
                      </div>
                    </div>
                    <div>
                      <Label htmlFor="create-panCard">PAN Card <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-panCard"
                        value={formData.panCard || ''}
                        onChange={(e) => {
                          // Strip spaces, force uppercase, and limit to 10 characters
                          const panCard = e.target.value.replace(/\s+/g, '').toUpperCase().slice(0, 10);
                          setFormData((prev) => ({ ...prev, panCard }));
                          const isFormatValid = validatePanCard(panCard);
                          setPanCardDuplicateError(isFormatValid ? getPanDuplicateValidationError(panCard) : '');
                        }}
                        onBlur={() => {
                          const normalized = normalizePanNumber(formData.panCard);
                          const isFormatValid = validatePanCard(normalized);
                          setPanCardDuplicateError(isFormatValid ? getPanDuplicateValidationError(normalized) : '');
                        }}
                        required
                        maxLength={10}
                        aria-invalid={Boolean(panCardError || panCardDuplicateError)}
                        className={`mt-1 ${panCardError || panCardDuplicateError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., ABCDE1234F"
                      />
                      {panCardError && (
                        <p className="text-red-500 text-sm mt-1">{panCardError}</p>
                      )}
                      {panCardDuplicateError && (
                        <p className="text-red-500 text-sm mt-1">{panCardDuplicateError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-aadharCard">Aadhar Card <span className="text-red-500">*</span></Label>
                      <Input
                        id="create-aadharCard"
                        value={formData.aadharCard || ''}
                        onChange={(e) => {
                          const formatted = formatAadharInput(e.target.value);
                          setFormData((prev) => ({ ...prev, aadharCard: formatted }));
                          const isFormatValid = validateAadharCard(formatted);
                          setAadharCardDuplicateError(isFormatValid ? getAadharDuplicateValidationError(formatted) : '');
                        }}
                        onBlur={() => {
                          const formatted = formatAadharInput(formData.aadharCard || '');
                          const isFormatValid = validateAadharCard(formatted);
                          setAadharCardDuplicateError(isFormatValid ? getAadharDuplicateValidationError(formatted) : '');
                        }}
                        required
                        aria-invalid={Boolean(aadharCardError || aadharCardDuplicateError)}
                        className={`mt-1 ${aadharCardError || aadharCardDuplicateError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                        placeholder="e.g., 1234-5678-9012"
                      />
                      {aadharCardError && (
                        <p className="text-red-500 text-sm mt-1">{aadharCardError}</p>
                      )}
                      {aadharCardDuplicateError && (
                        <p className="text-red-500 text-sm mt-1">{aadharCardDuplicateError}</p>
                      )}
                    </div>

                    <div>
                      <Label htmlFor="create-shift">Shift <span className="text-red-500">*</span></Label>
                      <Select
                        value={formData.shift || ''}
                        onValueChange={(value) => {
                          setFormData((prev) => ({ ...prev, shift: value as ShiftType }));
                          setShiftError('');
                        }}
                      >
                        <SelectTrigger
                          id="create-shift"
                          aria-invalid={Boolean(shiftError)}
                          className={cn(
                            "mt-1 w-full min-w-0 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate",
                            shiftError && "border-red-500 focus:ring-red-500"
                          )}
                        >
                          <SelectValue placeholder="Select Shift" />
                        </SelectTrigger>
                        <SelectContent>
                          {shiftOptions.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {shiftError && (
                        <p className="text-red-500 text-sm mt-1">{shiftError}</p>
                      )}
                    </div>
                    <div id="create-gender" tabIndex={-1}>
                      <Label>Gender <span className="text-red-500">*</span></Label>
                      <RadioGroup
                        value={formData.gender || ''}
                        onValueChange={(value) => {
                          setFormData((prev) => ({ ...prev, gender: value as 'male' | 'female' | 'other' }));
                          setGenderError('');
                        }}
                        className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-4 mt-2"
                      >
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="male" id="create-male" />
                          <Label htmlFor="create-male">Male</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="female" id="create-female" />
                          <Label htmlFor="create-female">Female</Label>
                        </div>
                        <div className="flex items-center space-x-2">
                          <RadioGroupItem value="other" id="create-other" />
                          <Label htmlFor="create-other">Other</Label>
                        </div>
                      </RadioGroup>
                      {genderError && (
                        <p className="text-red-500 text-sm mt-1">{genderError}</p>
                      )}
                    </div>
                    <div>
                      <Label htmlFor="create-employeeType">Employee Type <span className="text-red-500">*</span></Label>
                      <Select
                        value={formData.employeeType || ''}
                        onValueChange={(value) => {
                          setFormData((prev) => ({ ...prev, employeeType: value as 'contract' | 'permanent' }));
                          setEmployeeTypeError('');
                        }}
                      >
                        <SelectTrigger
                          id="create-employeeType"
                          aria-invalid={Boolean(employeeTypeError)}
                          className={cn(
                            "mt-1 w-full min-w-0 text-left [&>span]:flex-1 [&>span]:text-left [&>span]:truncate",
                            employeeTypeError && "border-red-500 focus:ring-red-500"
                          )}
                        >
                          <SelectValue placeholder="Select Employee Type" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="contract">Contract-based</SelectItem>
                          <SelectItem value="permanent">Permanent</SelectItem>
                          {formData.employeeType?.trim() && !['contract', 'permanent'].includes(formData.employeeType.trim()) && (
                            <SelectItem value={formData.employeeType.trim()}>{formData.employeeType.trim()}</SelectItem>
                          )}
                        </SelectContent>
                      </Select>
                      {employeeTypeError && (
                        <p className="text-red-500 text-sm mt-1">{employeeTypeError}</p>
                      )}
                    </div>
                  </div>
                  <DialogFooter className="dialog-footer flex-shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end sm:gap-3 border-t border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 !px-6 !pt-3 !pb-5">
                    <Button variant="outline" onClick={() => setIsCreateDialogOpen(false)} className="border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 font-medium">
                      Cancel
                    </Button>
                    <Button onClick={handleCreateEmployee} className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md font-medium gap-2" disabled={isCreating}>
                      {isCreating ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Creating...
                        </>
                      ) : (
                        <>
                          <Plus className="h-4 w-4" />
                          Create Employee
                        </>
                      )}
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>


            </div>
          </div>
        </CardHeader >
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 mb-6">
            <div className="flex-1 min-w-0 w-full">
              <div className="flex flex-col gap-2">
                <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Search</Label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground flex-shrink-0" />
                  <Input
                    placeholder="Search by name, ID, or email..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))}
                    className="pl-10 pr-4 h-11 w-full bg-white dark:bg-gray-950 border-2 border-[#000000] focus:ring-2 focus:ring-blue-500" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}
                    aria-label="Search employees"
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2 w-full sm:w-44">
              <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Department</Label>
              <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
                <SelectTrigger style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-[#000000] hover:border-purple-300 dark:hover:border-purple-700 transition-all duration-300 hover:shadow-md flex-shrink-0">
                  <UserIcon className="h-4 w-4 mr-2 text-purple-600" />
                  <SelectValue placeholder="All Departments" />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-2xl">
                  <SelectItem value="all" className="cursor-pointer hover:bg-blue-50 dark:hover:bg-blue-950 transition-colors font-medium">
                    <div className="flex items-center gap-2">
                      All Departments
                    </div>
                  </SelectItem>
                  {departments
                    .filter((dept): dept is string => typeof dept === 'string' && dept.trim().length > 0)
                    .map((dept) => {
                      const cleanDept = dept.trim();
                      return (
                        <SelectItem key={cleanDept} value={cleanDept} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors">
                          <div className="flex items-center gap-2">
                            {cleanDept}
                          </div>
                        </SelectItem>
                      );
                    })}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2 w-full sm:w-44">
              <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Role</Label>
              <Select value={selectedRole} onValueChange={setSelectedRole}>
                <SelectTrigger style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-[#000000] hover:border-purple-300 dark:hover:border-purple-700 transition-all duration-300 hover:shadow-md flex-shrink-0">
                  <UserIcon className="h-4 w-4 mr-2 text-purple-600" />
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-2xl">
                  <SelectItem value="all" className="cursor-pointer hover:bg-purple-50 dark:hover:bg-purple-950 transition-colors font-medium">
                    <div className="flex items-center gap-2">
                      All Roles
                    </div>
                  </SelectItem>
                  {user?.role === 'admin' || user?.role === 'hr' ? null : (
                    <SelectItem value="Admin" className="cursor-pointer hover:bg-red-50 dark:hover:bg-red-950 transition-colors">
                      <div className="flex items-center gap-2">
                        Admin
                      </div>
                    </SelectItem>
                  )}
                  {user?.role === 'hr' ? null : (
                    <SelectItem value="HR" className="cursor-pointer hover:bg-purple-50 dark:hover:bg-purple-950 transition-colors">
                      <div className="flex items-center gap-2">
                        HR
                      </div>
                    </SelectItem>
                  )}
                  <SelectItem value="Manager" className="cursor-pointer hover:bg-orange-50 dark:hover:bg-orange-950 transition-colors">
                    <div className="flex items-center gap-2">
                      Manager
                    </div>
                  </SelectItem>
                  <SelectItem value="TeamLead" className="cursor-pointer hover:bg-cyan-50 dark:hover:bg-cyan-950 transition-colors">
                    <div className="flex items-center gap-2">
                      TeamLead
                    </div>
                  </SelectItem>
                  <SelectItem value="Employee" className="cursor-pointer hover:bg-green-50 dark:hover:bg-green-950 transition-colors">
                    <div className="flex items-center gap-2">
                      Employee
                    </div>
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2 w-full sm:w-44">
              <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Status</Label>
              <Select value={selectedStatus} onValueChange={setSelectedStatus}>
                <SelectTrigger style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} className="w-full h-11 bg-white dark:bg-gray-950 border-2 border-[#000000] hover:border-purple-300 dark:hover:border-purple-700 transition-all duration-300 hover:shadow-md flex-shrink-0">
                  <UserIcon className="h-4 w-4 mr-2 text-purple-600" />
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent className="border-2 shadow-2xl">
                  <SelectItem value="all" className="cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-colors font-medium">
                    All Status
                  </SelectItem>
                  <SelectItem value="active" className="cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950 transition-colors">
                    Active
                  </SelectItem>
                  <SelectItem value="inactive" className="cursor-pointer hover:bg-red-50 dark:hover:bg-red-950 transition-colors">
                    Inactive
                  </SelectItem>
                  <SelectItem value="ex-employee" className="cursor-pointer hover:bg-orange-50 dark:hover:bg-orange-950 transition-colors">
                    Ex Employee
                  </SelectItem>
                  <SelectItem value="new-joinee" className="cursor-pointer hover:bg-pink-50 dark:hover:bg-pink-950 transition-colors">
                    New Joinee
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="rounded-xl border-2 border-[#000000] overflow-hidden shadow-lg">
            <Table className="w-full table-auto min-w-[880px]">
              <TableHeader className="bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[44px] min-w-[44px] px-2 text-center align-middle font-semibold">
                    <div className="flex items-center justify-center">
                      <input
                        type="checkbox"
                        className="rounded border-gray-400 cursor-pointer h-4 w-4"
                        checked={paginatedEmployees.length > 0 && paginatedEmployees.every(e => selectedEmployeeIds.includes(e.employeeId))}
                        onChange={(ev) => {
                          if (ev.target.checked) {
                            const newIds = paginatedEmployees.map(e => e.employeeId).filter(id => !selectedEmployeeIds.includes(id));
                            setSelectedEmployeeIds(prev => [...prev, ...newIds]);
                          } else {
                            const pageIds = new Set(paginatedEmployees.map(e => e.employeeId));
                            setSelectedEmployeeIds(prev => prev.filter(id => !pageIds.has(id)));
                          }
                        }}
                        title="Select all on this page"
                      />
                    </div>
                  </TableHead>
                  {[
                    { label: 'PHOTO', className: 'w-[64px] min-w-[64px] px-2' },
                    { label: 'EMPLOYEE ID', className: 'min-w-[96px] max-w-[125px] px-2.5' },
                    { label: 'NAME', className: 'min-w-[125px] max-w-[165px] px-2.5' },
                    { label: 'EMAIL', className: 'min-w-[145px] max-w-[195px] px-2.5' },
                    { label: 'DEPARTMENT', className: 'min-w-[110px] max-w-[155px] px-2.5' },
                    { label: 'ROLE / DESIGNATION', className: 'min-w-[145px] max-w-[185px] px-2.5' },
                    { label: 'STATUS', className: 'min-w-[82px] px-2.5' },
                    { label: 'ACTIONS', className: 'w-[116px] min-w-[116px] px-2.5' },
                  ].map((col) => (
                    <TableHead
                      key={col.label}
                      className={cn(
                        col.className,
                        'text-center align-middle whitespace-nowrap text-[12px] xl:text-[13px] font-bold tracking-wide text-black dark:text-white'
                      )}
                      style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}
                    >
                      {col.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-8">
                      <div className="flex items-center justify-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Loading employees...</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : filteredEmployees.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="text-center py-8 text-muted-foreground">
                      No employees found
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedEmployees.map((employee, rowIndex) => {
                    const roleStr = typeof employee.role === 'string' ? employee.role : normalizeStringField(employee.role);
                    const deptStr = typeof employee.department === 'string' ? employee.department : normalizeStringField(employee.department);
                    const statusStr = typeof employee.status === 'string' ? employee.status : normalizeStringField(employee.status);
                    const nameStr = typeof employee.name === 'string' ? employee.name : normalizeStringField(employee.name);
                    const rowKey = employee.employeeId || String(employee.id ?? '') || `row-${rowIndex}`;

                    const departmentDisplay =
                      roleStr.toLowerCase() === 'hr' || !deptStr
                        ? 'No Dept'
                        : deptStr;

                    return (
                      <TableRow key={rowKey} className={`hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors border-b ${selectedEmployeeIds.includes(employee.employeeId) ? 'bg-blue-50/60 dark:bg-blue-950/20' : ''}`}>
                        <TableCell className="w-[44px] min-w-[44px] px-2 text-center align-middle">
                          <div className="flex items-center justify-center">
                            <input
                              type="checkbox"
                              className="rounded border-gray-400 cursor-pointer h-4 w-4"
                              checked={selectedEmployeeIds.includes(employee.employeeId)}
                              onChange={(ev) => {
                                if (ev.target.checked) {
                                  setSelectedEmployeeIds(prev => [...prev, employee.employeeId]);
                                } else {
                                  setSelectedEmployeeIds(prev => prev.filter(id => id !== employee.employeeId));
                                }
                              }}
                            />
                          </div>
                        </TableCell>
                        <TableCell className="w-[64px] min-w-[64px] px-2 text-center align-middle">
                          <Avatar className="h-9 w-9 sm:h-10 sm:w-10 mx-auto border-2 border-blue-200 dark:border-blue-800">
                            <AvatarImage src={employee.photoUrl} alt={nameStr} />
                            <AvatarFallback className="bg-gradient-to-br from-blue-500 to-indigo-600 text-white font-semibold">{getEmployeeInitials(nameStr) || '-'}</AvatarFallback>
                          </Avatar>
                        </TableCell>
                        <TableCell className="min-w-[96px] max-w-[125px] px-2.5 text-center align-middle" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "13px" }}>
                          <div className="max-w-[110px] mx-auto truncate text-center text-black dark:text-white" title={employee.employeeId}>
                            {employee.employeeId || '-'}
                          </div>
                        </TableCell>
                        <TableCell className="min-w-[125px] max-w-[165px] px-2.5 text-center align-middle" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "13px" }}>
                          <div className="flex items-center justify-center min-w-0">
                            <button
                              onClick={() => openViewDialog(employee)}
                              className="inline-flex items-center justify-center gap-1.5 max-w-[150px] min-w-0 mx-auto hover:text-blue-600 dark:hover:text-blue-400 hover:underline text-center font-medium group text-black dark:text-white"
                              title={`${nameStr || 'Employee'} — Click to view employee details`}
                            >
                              <span className="break-words line-clamp-2 min-w-0">{nameStr || '-'}</span>
                              <Eye className="h-3.5 w-3.5 shrink-0 text-gray-400 hidden group-hover:inline-block" />
                            </button>
                          </div>
                        </TableCell>
                        <TableCell className="min-w-[145px] max-w-[195px] px-2.5 text-center align-middle" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "13px" }}>
                          <div className="max-w-[180px] mx-auto truncate text-center text-black dark:text-white" title={employee.email}>
                            {employee.email || '-'}
                          </div>
                        </TableCell>
                        <TableCell className="min-w-[110px] max-w-[155px] px-2.5 text-center align-middle">
                          <span
                            className="block max-w-[140px] mx-auto text-center [overflow-wrap:anywhere] text-[13px] text-black dark:text-white"
                            style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}
                            title={departmentDisplay}
                          >
                            {departmentDisplay}
                          </span>
                        </TableCell>
                        <TableCell className="min-w-[145px] max-w-[185px] px-2.5 text-center align-middle">
                          {(() => {
                            const normalizedRole = getInternalRole(roleStr);
                            const color = ROLE_COLOR_MAP[normalizedRole] || ROLE_COLOR_MAP.employee;
                            const roleDisplay = roleStr
                              ? roleStr.charAt(0).toUpperCase() + roleStr.slice(1).replace('_', ' ')
                              : '-';
                            const designationDisplay = formatDesignation(employee.designation);

                            return (
                              <div className="flex flex-col items-center justify-center text-center gap-0.5 max-w-[170px] mx-auto min-w-0">
                                <span
                                  className="truncate max-w-full leading-tight"
                                  style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color, fontSize: "12px", fontWeight: "bold" }}
                                  title={roleDisplay}
                                >
                                  {roleDisplay}
                                </span>
                                {designationDisplay && (
                                  <span
                                    className="text-[12px] font-medium text-slate-600 dark:text-slate-400 leading-snug break-words text-center max-w-full"
                                    style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}
                                    title={designationDisplay}
                                  >
                                    {designationDisplay}
                                  </span>
                                )}
                              </div>
                            );
                          })()}
                        </TableCell>
                        <TableCell className="min-w-[82px] px-2.5 text-center align-middle whitespace-nowrap">
                          <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: statusStr === 'active' ? "#10B981" : statusStr === 'ex-employee' ? "#F97316" : "#EF4444", fontSize: "12px", fontWeight: "bold" }}>
                            {statusStr ? (statusStr === 'ex-employee' ? 'Ex-Employee' : statusStr.charAt(0).toUpperCase() + statusStr.slice(1)) : '-'}
                          </span>
                        </TableCell>
                        <TableCell className="w-[116px] min-w-[116px] px-2.5 text-center align-middle whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openViewDialog(employee)}
                              disabled={isDeleting === employee.employeeId}
                              className="h-8 w-8 p-0 hover:bg-blue-100 hover:text-blue-600 dark:hover:bg-blue-900 transition-all hover:scale-110 rounded-lg"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => openEditDialog(employee)}
                              disabled={isDeleting === employee.employeeId}
                              className="h-8 w-8 p-0 hover:bg-amber-100 hover:text-amber-600 dark:hover:bg-amber-900 transition-all hover:scale-110 rounded-lg"
                            >
                              <Edit className="h-4 w-4" />
                            </Button>

                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleToggleStatus(employee.employeeId)}
                              disabled={isDeleting === employee.employeeId}
                              className={`h-8 w-8 p-0 transition-all hover:scale-110 rounded-lg ${employee.status === 'active' ? 'hover:bg-green-100 dark:hover:bg-green-900/40' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                              title={employee.status === 'active' ? 'Deactivate' : 'Activate'}
                            >
                              {employee.status === 'active' ? (
                                <ToggleRight className="h-5 w-5 text-green-600 dark:text-green-400" />
                              ) : (
                                <ToggleLeft className="h-5 w-5 text-slate-400 dark:text-slate-500" />
                              )}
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

          {/* Pagination - Always show for consistent UI with Show count dropdown */}
          <div className="mt-6 px-2">
            <Pagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredEmployees.length}
              itemsPerPage={itemsPerPage}
              onPageChange={setCurrentPage}
              onItemsPerPageChange={setItemsPerPage}
              showItemsPerPage={true}
            />
          </div>
        </CardContent>
      </Card >

      <Dialog
        open={isEditDialogOpen}
        onOpenChange={(open) => {
          setIsEditDialogOpen(open);
          if (!open) {
            setIsDeptPopoverOpen(false);
            setDeptSearchValue('');
            clearValidationErrors();
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-[560px] max-h-[90vh] flex flex-col overflow-hidden !p-0 border-2 border-[#000000] shadow-2xl">
          <DialogHeader className="flex-shrink-0 !pr-12">
            <DialogTitle>Update Employee / User</DialogTitle>
            <DialogDescription>Update the employee / user details below</DialogDescription>
          </DialogHeader>
          <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden !px-6 !py-5 space-y-5" onKeyDown={handleEditKeyDown}>
            <div className="flex flex-col items-center gap-3">
              <div
                className="relative w-24 h-24 sm:w-28 sm:h-28 cursor-pointer group flex-shrink-0"
                onClick={() => editFileInputRef.current?.click()}
              >
                {imagePreview ? (
                  <img
                    src={imagePreview}
                    alt="Preview"
                    className="w-full h-full object-cover rounded-full border-4 border-blue-200 shadow-lg group-hover:shadow-xl transition-shadow"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-50 rounded-full border-4 border-dashed border-blue-300 hover:border-blue-500 hover:bg-blue-100 transition-all shadow-md group-hover:shadow-lg">
                    <Upload className="h-8 w-8 text-blue-500 mb-1" />
                    <span className="text-xs font-semibold text-blue-600">Add Photo</span>
                  </div>
                )}
                <Input
                  id="edit-photo"
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  className="hidden"
                  ref={editFileInputRef}
                />
              </div>
              <p className="text-sm text-center text-slate-600 dark:text-slate-400">
                Click to upload or change photo
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0 items-start">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-employeeId" className="block">
                  Employee ID * <span className="text-xs text-gray-500 font-normal">(Uppercase &amp; Numbers)</span>
                </Label>
                <Input
                  id="edit-employeeId"
                  value={formData.employeeId || ''}
                  onChange={(e) => {
                    // Convert to uppercase and remove all non-alphanumeric characters
                    const value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
                    setFormData((prev) => ({ ...prev, employeeId: value }));
                  }}
                  required
                  className="w-full h-10"
                  placeholder="e.g., EMP001"
                />
                {formData.employeeId && !/[A-Z]/.test(formData.employeeId) && (
                  <p className="text-red-500 text-xs mt-1">Employee ID must contain at least one letter</p>
                )}
                {formData.employeeId && !/[0-9]/.test(formData.employeeId) && (
                  <p className="text-red-500 text-xs mt-1">Employee ID must contain at least one number</p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-name" className="block">Name *</Label>
                <Input
                  id="edit-name"
                  value={formData.name || ''}
                  onChange={(e) => {
                    // Only allow alphabetic characters and spaces
                    const value = e.target.value.replace(/[^a-zA-Z\s]/g, '');
                    setFormData((prev) => ({ ...prev, name: value }));
                    validateName(value);
                  }}
                  onBlur={() => validateName(formData.name || '')}
                  required
                  className={`w-full h-10 ${nameError ? 'border-red-500' : ''}`}
                  placeholder="e.g., John Doe"
                />
                {nameError && (
                  <p className="text-red-500 text-xs mt-1">{nameError}</p>
                )}
              </div>

              <div className="sm:col-span-2 min-w-0 space-y-1.5">
                <Label htmlFor="edit-email" className="block">Email *</Label>
                <Input
                  id="edit-email"
                  type="email"
                  value={formData.email || ''}
                  onChange={(e) => {
                    const email = e.target.value;
                    setFormData((prev) => ({ ...prev, email }));
                    validateEmail(email);
                  }}
                  onBlur={() => validateEmail(formData.email || '')}
                  required
                  className={`w-full h-10 ${emailError ? 'border-red-500' : ''}`}
                />
                {emailError && (
                  <p className="text-red-500 text-xs mt-1">{emailError}</p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-role" className="block">Role *</Label>
                <Select
                  value={formData.role || 'employee'}
                  onValueChange={(value) => {
                    const roleValue = value as UserRole;
                    // Auto-set designation based on role if currently empty
                    let newDesignation = formData.designation || '';
                    if (!newDesignation) {
                      if (roleValue === 'hr') {
                        newDesignation = 'HR';
                      } else if (roleValue === 'manager') {
                        newDesignation = 'Manager';
                      }
                    }

                    // Clear HR department if role is not HR
                    let currentDept = formData.department || '';
                    if (roleValue !== 'hr' && currentDept.toLowerCase() === 'hr') {
                      currentDept = '';
                    }

                    let currentSelectedDepts = [...selectedDepartments];
                    if (roleValue === 'hr') {
                      // If role is HR, automatically select ALL departments
                      currentSelectedDepts = [...departments];
                    } else {
                      currentSelectedDepts = currentSelectedDepts.filter(d => d.toLowerCase() !== 'hr');
                    }

                    // If switching TO manager, migrate single department TO multi-select list
                    if (roleValue === 'manager' && currentDept && currentSelectedDepts.length === 0) {
                      currentSelectedDepts = [currentDept];
                    }

                    // If switching FROM hr/manager, migrate first selected department TO single select
                    if (roleValue !== 'hr' && roleValue !== 'manager' && currentSelectedDepts.length > 0) {
                      currentDept = currentSelectedDepts[0];
                    }

                    // Update states
                    setSelectedDepartments(dedupeDepartments(currentSelectedDepts));
                    setFormData(prev => ({
                      ...prev,
                      role: roleValue,
                      designation: newDesignation,
                      department: currentDept
                    }));
                  }}
                >
                  <SelectTrigger id="edit-role" className="w-full h-10 min-w-0">
                    {formData.role ? (
                      <span className="truncate">
                        {formData.role === 'admin' && 'Admin'}
                        {formData.role === 'hr' && 'HR'}
                        {formData.role === 'manager' && 'Manager'}
                        {formData.role === 'team_lead' && 'Team Lead'}
                        {formData.role === 'employee' && 'Employee'}
                      </span>
                    ) : (
                      <SelectValue placeholder="Select Role" />
                    )}
                  </SelectTrigger>
                  <SelectContent>
                    {user?.role !== 'admin' && user?.role !== 'hr' && (
                      <SelectItem value="admin">Admin</SelectItem>
                    )}
                    {user?.role === 'admin' && (
                      <SelectItem value="hr">HR</SelectItem>
                    )}
                    <SelectItem value="manager">Manager</SelectItem>
                    <SelectItem value="team_lead">TeamLead</SelectItem>
                    <SelectItem value="employee">Employee</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-joiningDate" className="block">
                  Joining Date <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="edit-joiningDate"
                  type="date"
                  min={MIN_JOINING_DATE}
                  max={getLocalTodayString()}
                  value={formData.joiningDate || ''}
                  onChange={(e) => {
                    const value = e.target.value;
                    setFormData((prev) => ({ ...prev, joiningDate: value }));
                    validateJoiningDate(value);
                  }}
                  onBlur={() => validateJoiningDate(formData.joiningDate || '')}
                  required
                  aria-invalid={Boolean(joiningDateError)}
                  className={`w-full h-10 ${joiningDateError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                />
                {joiningDateError && (
                  <p className="text-red-500 text-xs mt-1">{joiningDateError}</p>
                )}
              </div>

              {/* Single Department Selection / Create Department in Edit */}
              <div className="sm:col-span-2 min-w-0 space-y-1.5">
                <Label htmlFor="edit-department" className="block">
                  {isHROrManager ? "Primary Department (Optional)" : "Department *"}
                </Label>
                <div ref={editDeptDropdownRef} className="relative w-full min-w-0">
                  <Button
                    id="edit-department"
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={isDeptPopoverOpen}
                    onClick={() => setIsDeptPopoverOpen((prev) => !prev)}
                    className="w-full min-w-0 justify-between h-10 px-3 font-normal overflow-hidden"
                    disabled={isCreatingDepartment}
                  >
                    <span className="truncate flex-1 min-w-0 text-left">
                      {formData.department
                        ? departments.find((d) => d.toLowerCase() === formData.department?.toLowerCase()) || formData.department
                        : "Select or type department"}
                    </span>
                    {isCreatingDepartment ? (
                      <Loader2 className="ml-2 h-4 w-4 shrink-0 animate-spin opacity-50" />
                    ) : (
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    )}
                  </Button>
                  {isDeptPopoverOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1 z-30 w-full min-w-0 rounded-md border border-slate-200 dark:border-slate-700 bg-popover text-popover-foreground shadow-lg overflow-hidden">
                      <Command className="w-full min-w-0">
                        <CommandInput
                          placeholder="Search department..."
                          value={deptSearchValue}
                          onValueChange={(val) => setDeptSearchValue(val.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, ''))}
                        />
                        <CommandList className="max-h-[220px] overflow-y-auto overflow-x-hidden">
                          {deptSearchValue.trim().length > 0 &&
                            !departments.some(d => d.toLowerCase() === deptSearchValue.toLowerCase()) &&
                            (deptSearchValue.toLowerCase() !== 'hr' || isHR) && (
                              <CommandGroup heading="New Department">
                                <CommandItem
                                  value={deptSearchValue}
                                  onSelect={() => handleCreateDepartment(deptSearchValue)}
                                  className="cursor-pointer text-blue-600 font-medium w-full min-w-0"
                                >
                                  <Plus className="mr-2 h-4 w-4 shrink-0" />
                                  <span className="truncate flex-1 min-w-0 block">
                                    Create "{deptSearchValue}"
                                  </span>
                                </CommandItem>
                              </CommandGroup>
                            )}
                          <CommandEmpty className="py-4 text-center text-sm text-muted-foreground">
                            {deptSearchValue.trim().length === 0 ? "No departments available." : "No matching departments found."}
                          </CommandEmpty>
                          <CommandGroup heading="Existing Departments">
                            {visibleDepartments.map((dept) => (
                              <CommandItem
                                key={dept}
                                value={dept}
                                onSelect={() => {
                                  setFormData(prev => ({ ...prev, department: dept }));
                                  if (isHROrManager) {
                                    setSelectedDepartments((prev) => dedupeDepartments([...prev, dept]));
                                  }
                                  setIsDeptPopoverOpen(false);
                                  setDeptSearchValue('');
                                }}
                                className="cursor-pointer w-full min-w-0"
                              >
                                <Check
                                  className={cn(
                                    "mr-2 h-4 w-4 shrink-0",
                                    formData.department?.toLowerCase() === dept.toLowerCase() ? "opacity-100" : "opacity-0"
                                  )}
                                />
                                <span className="truncate flex-1 min-w-0 block">
                                  {dept}
                                </span>
                              </CommandItem>
                            ))}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </div>
                  )}
                </div>
              </div>

              {/* Multiple Department Selection for Manager or HR in Edit */}
              {isHROrManager && (
                <div className="sm:col-span-2 min-w-0 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label>Assigned Departments {isManager && '*'}</Label>
                    {visibleDepartments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const allSelected = visibleDepartments.every((d) =>
                            hasDepartment(selectedDepartments, d),
                          );
                          if (allSelected) {
                            setSelectedDepartments([]);
                          } else {
                            setSelectedDepartments(dedupeDepartments(visibleDepartments));
                          }
                        }}
                        className="text-xs text-blue-600 hover:text-blue-800 font-medium shrink-0"
                      >
                        {visibleDepartments.every((d) => hasDepartment(selectedDepartments, d))
                          ? 'Deselect All'
                          : 'Select All'}
                      </button>
                    )}
                  </div>
                  <div className="space-y-2 max-h-32 w-full min-w-0 overflow-y-auto overflow-x-hidden border rounded-md p-2.5 bg-white dark:bg-slate-950">
                    {visibleDepartments.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No departments available</p>
                    ) : (
                      visibleDepartments.map((dept) => (
                        <div key={dept} className="flex items-start space-x-2 w-full min-w-0">
                          <input
                            type="checkbox"
                            id={`edit-dept-${dept}`}
                            checked={hasDepartment(selectedDepartments, dept)}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDepartments((prev) => dedupeDepartments([...prev, dept]));
                              } else {
                                setSelectedDepartments((prev) => removeDepartment(prev, dept));
                              }
                            }}
                            className="mt-1 rounded border-gray-300 shrink-0"
                          />
                          <Label htmlFor={`edit-dept-${dept}`} className="flex-1 min-w-0 text-sm font-normal leading-snug break-words [overflow-wrap:anywhere] cursor-pointer">
                            {dept}
                          </Label>
                        </div>
                      ))
                    )}
                  </div>
                  {selectedDepartments.length > 0 && (
                    <p className="text-xs text-muted-foreground mt-1 break-words [overflow-wrap:anywhere]">
                      Selected:{' '}
                      {visibleDepartments.length > 0 &&
                        visibleDepartments.every((d) => hasDepartment(selectedDepartments, d))
                        ? 'All Departments'
                        : dedupeDepartments(selectedDepartments).join(', ')}
                    </p>
                  )}
                </div>
              )}

              {/* Designation & Phone */}
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-designation" className="block">
                  Designation <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="edit-designation"
                  value={formData.designation || ''}
                  onChange={(e) => {
                    const value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                    setFormData((prev) => ({ ...prev, designation: value }));
                    setDesignationError(getDesignationValidationError(value));
                  }}
                  onBlur={() => setDesignationError(getDesignationValidationError(formData.designation || ''))}
                  required
                  aria-invalid={Boolean(designationError)}
                  className={`w-full h-10 ${designationError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                  placeholder="e.g., Software Engineer"
                />
                {designationError && (
                  <p className="text-red-500 text-xs mt-1">{designationError}</p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-phone" className="block">
                  Phone <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="edit-phone"
                  value={formData.phone || ''}
                  onChange={(e) => {
                    const phone = handlePhoneInput(e.target.value, formData.countryCode || '+91');
                    setFormData((prev) => ({ ...prev, phone }));
                    validatePhoneNumber(phone.replace(/[^0-9]/g, ''), formData.countryCode || '+91');
                  }}
                  onBlur={() => validatePhoneNumber((formData.phone || '').replace(/[^0-9]/g, ''), formData.countryCode || '+91')}
                  required
                  className={`w-full h-10 ${phoneError ? 'border-red-500' : ''}`}
                  placeholder="e.g., 9876543210"
                />
                {phoneError && (
                  <p className="text-red-500 text-xs mt-1">{phoneError}</p>
                )}
              </div>

              <div className="sm:col-span-2 min-w-0 space-y-1.5">
                <Label htmlFor="edit-alternatePhone" className="block">
                  Alternate Phone Number
                </Label>
                <Input
                  id="edit-alternatePhone"
                  value={formData.alternatePhone || ''}
                  onChange={(e) => {
                    const altPhone = handlePhoneInput(e.target.value, formData.countryCode || '+91', setAlternatePhoneError);
                    setFormData((prev) => ({ ...prev, alternatePhone: altPhone }));
                    const primaryDigits = (formData.phone || '').replace(/[^0-9]/g, '');
                    setAlternatePhoneError(
                      getAlternatePhoneValidationError(
                        altPhone.replace(/[^0-9]/g, ''),
                        primaryDigits,
                        formData.countryCode || '+91',
                      ),
                    );
                  }}
                  onBlur={() => {
                    const primaryDigits = (formData.phone || '').replace(/[^0-9]/g, '');
                    setAlternatePhoneError(
                      getAlternatePhoneValidationError(
                        (formData.alternatePhone || '').replace(/[^0-9]/g, ''),
                        primaryDigits,
                        formData.countryCode || '+91',
                      ),
                    );
                  }}
                  aria-invalid={Boolean(alternatePhoneError)}
                  className={`w-full h-10 ${alternatePhoneError ? 'border-red-500 focus-visible:ring-red-500' : ''}`}
                  placeholder="e.g., 9876543211"
                />
                {alternatePhoneError && (
                  <p className="text-red-500 text-xs mt-1">{alternatePhoneError}</p>
                )}
              </div>

              {/* Address */}
              <div className="sm:col-span-2 min-w-0 space-y-2">
                <Label className="block">Address <span className="text-red-500">*</span></Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-houseNo" className="text-xs block">House No. / Flat No.</Label>
                    <Input
                      id="edit-houseNo"
                      value={addressFields.houseNo || ''}
                      onChange={(e) => setAddressFields((prev) => ({ ...prev, houseNo: e.target.value }))}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., 123"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-street" className="text-xs block">House Name / Building Name</Label>
                    <Input
                      id="edit-street"
                      value={addressFields.street || ''}
                      onChange={(e) => setAddressFields((prev) => ({ ...prev, street: e.target.value }))}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., Main St"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-area" className="text-xs block">Area</Label>
                    <Input
                      id="edit-area"
                      value={addressFields.area || ''}
                      onChange={(e) => setAddressFields((prev) => ({ ...prev, area: e.target.value }))}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., Downtown"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-city" className="text-xs block">City</Label>
                    <Input
                      id="edit-city"
                      value={addressFields.city || ''}
                      onChange={(e) => setAddressFields((prev) => ({ ...prev, city: e.target.value }))}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., Mumbai"
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-pincode" className="text-xs block">Pincode</Label>
                    <Input
                      id="edit-pincode"
                      value={addressFields.pincode || ''}
                      onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9]/g, '').slice(0, 6);
                        setAddressFields((prev) => ({ ...prev, pincode: value }));
                      }}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., 400001"
                      maxLength={6}
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="edit-state" className="text-xs block">State</Label>
                    <Input
                      id="edit-state"
                      value={addressFields.state || ''}
                      onChange={(e) => setAddressFields((prev) => ({ ...prev, state: e.target.value }))}
                      className="w-full h-10 text-sm"
                      placeholder="e.g., Maharashtra"
                    />
                  </div>
                </div>
              </div>

              {/* PAN & Aadhar */}
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-panCard" className="block">PAN Card *</Label>
                <Input
                  id="edit-panCard"
                  value={formData.panCard || ''}
                  onChange={(e) => {
                    // Limit to maximum 10 characters
                    const panCard = e.target.value.toUpperCase().slice(0, 10);
                    setFormData((prev) => ({ ...prev, panCard }));
                    validatePanCard(panCard);
                    // Clear duplicate error when user starts typing
                    if (panCardDuplicateError) {
                      setPanCardDuplicateError('');
                    }
                  }}
                  required
                  maxLength={10}
                  className={`w-full h-10 ${panCardError || panCardDuplicateError ? 'border-red-500' : ''}`}
                  placeholder="e.g., ABCDE1234F"
                />
                {panCardError && (
                  <p className="text-red-500 text-xs mt-1">{panCardError}</p>
                )}
                {panCardDuplicateError && (
                  <p className="text-red-500 text-xs mt-1">{panCardDuplicateError}</p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-aadharCard" className="block">Aadhar Card *</Label>
                <Input
                  id="edit-aadharCard"
                  value={formData.aadharCard || ''}
                  onChange={(e) => {
                    const formatted = formatAadharInput(e.target.value);
                    setFormData((prev) => ({ ...prev, aadharCard: formatted }));
                    validateAadharCard(formatted);
                    // Clear duplicate error when user starts typing
                    if (aadharCardDuplicateError) {
                      setAadharCardDuplicateError('');
                    }
                  }}
                  required
                  className={`w-full h-10 ${aadharCardError || aadharCardDuplicateError ? 'border-red-500' : ''}`}
                  placeholder="e.g., 1234-5678-9012"
                />
                {aadharCardError && (
                  <p className="text-red-500 text-xs mt-1">{aadharCardError}</p>
                )}
                {aadharCardDuplicateError && (
                  <p className="text-red-500 text-xs mt-1">{aadharCardDuplicateError}</p>
                )}
              </div>

              {/* Shift & Employee Type */}
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-shift" className="block">Shift *</Label>
                <Select
                  value={formData.shift || ''}
                  onValueChange={(value) =>
                    setFormData((prev) => ({ ...prev, shift: value as ShiftType }))
                  }
                >
                  <SelectTrigger id="edit-shift" className="w-full h-10 min-w-0">
                    <SelectValue placeholder="Select Shift" />
                  </SelectTrigger>
                  <SelectContent>
                    {shiftOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-employeeType" className="block">
                  Employee Type <span className="text-red-500">*</span>
                </Label>
                <Select
                  value={formData.employeeType || ''}
                  onValueChange={(value) => setFormData((prev) => ({ ...prev, employeeType: value as 'contract' | 'permanent' }))}
                >
                  <SelectTrigger id="edit-employeeType" className="w-full h-10 min-w-0">
                    <SelectValue placeholder="Select Employee Type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="contract">Contract-based</SelectItem>
                    <SelectItem value="permanent">Permanent</SelectItem>
                    {formData.employeeType?.trim() && !['contract', 'permanent'].includes(formData.employeeType.trim()) && (
                      <SelectItem value={formData.employeeType.trim()}>{formData.employeeType.trim()}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>

              {/* Gender & Resignation Date */}
              <div className="min-w-0 space-y-2">
                <Label className="block">Gender <span className="text-red-500">*</span></Label>
                <RadioGroup
                  value={formData.gender || ''}
                  onValueChange={(value) => {
                    setFormData((prev) => ({ ...prev, gender: value as 'male' | 'female' | 'other' }));
                    setGenderError('');
                  }}
                  className="flex flex-wrap items-center gap-4 pt-1.5"
                >
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="male" id="edit-male" />
                    <Label htmlFor="edit-male" className="font-normal cursor-pointer">Male</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="female" id="edit-female" />
                    <Label htmlFor="edit-female" className="font-normal cursor-pointer">Female</Label>
                  </div>
                  <div className="flex items-center space-x-2">
                    <RadioGroupItem value="other" id="edit-other" />
                    <Label htmlFor="edit-other" className="font-normal cursor-pointer">Other</Label>
                  </div>
                </RadioGroup>
                {genderError && (
                  <p className="text-red-500 text-xs mt-1">{genderError}</p>
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="edit-resignationDate" className="block">Date of Resignation</Label>
                <Input
                  id="edit-resignationDate"
                  type="date"
                  value={formData.resignationDate || ''}
                  onChange={(e) => setFormData((prev) => ({ ...prev, resignationDate: e.target.value }))}
                  className="w-full h-10"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 !px-6 !py-4 flex-shrink-0 w-full">
            <Button variant="outline" onClick={() => setIsEditDialogOpen(false)} className="border-gray-300 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 font-medium">
              Cancel
            </Button>
            <Button onClick={handleUpdateEmployee} className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white shadow-md font-medium gap-2" disabled={isUpdating}>
              {isUpdating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Updating...
                </>
              ) : (
                <>
                  <Edit className="h-4 w-4" />
                  Update Employee
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isViewDialogOpen} onOpenChange={setIsViewDialogOpen}>
        <DialogContent className="w-[95vw] max-w-[450px] max-h-[85vh] flex flex-col p-0 border-2 border-[#000000]">
          <DialogHeader className="px-6 pt-6 pb-4 flex-shrink-0 border-b">
            <DialogTitle className="text-xl font-semibold">Employee Profile</DialogTitle>
            <DialogDescription>Quick profile preview</DialogDescription>
          </DialogHeader>
          {viewEmployee && (() => {
            const viewName = normalizeStringField(viewEmployee.name);
            const viewRole = normalizeStringField(viewEmployee.role);
            const viewStatus = normalizeStringField(viewEmployee.status);
            const viewDept = normalizeStringField(viewEmployee.department);
            const viewGender = normalizeStringField(viewEmployee.gender);
            const viewType = normalizeStringField(viewEmployee.employeeType);
            const viewShift = normalizeStringField(viewEmployee.shift).trim();
            return (
              <div className="flex-1 overflow-y-auto overflow-x-hidden px-6 py-4">
                <div className="flex flex-col items-center space-y-4 min-w-0">
                  <Avatar className="w-24 h-24 border-4 border-blue-100 dark:border-blue-900 shadow-lg flex-shrink-0">
                    <AvatarImage
                      src={viewEmployee.photoUrl || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(viewName || viewEmployee.name || 'employee')}`}
                      alt={viewName || viewEmployee.name || 'Employee'}
                      className="object-cover"
                    />
                    <AvatarFallback className="bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-200 text-xl font-bold">
                      {getEmployeeInitials(viewEmployee.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="text-center w-full min-w-0 px-1">
                    <h3 className="text-lg font-semibold break-words">{viewName || '-'}</h3>
                    <p className="text-sm text-muted-foreground mt-1 break-words">{formatDesignation(viewEmployee.designation) || '-'}</p>
                    <div className="mt-2 flex flex-col items-center gap-2">
                      <Badge className="bg-emerald-500 hover:bg-emerald-600 text-white border-0 shadow-sm rounded-full px-4 py-1 font-medium transition-all">
                        {viewRole ? viewRole.charAt(0).toUpperCase() + viewRole.slice(1).replace('_', ' ') : '-'}
                      </Badge>
                      <Badge className={`${viewStatus === 'active'
                        ? 'bg-emerald-500 hover:bg-emerald-600 text-white'
                        : 'bg-gray-400 hover:bg-gray-500 text-white'
                        } border-0 shadow-sm rounded-full px-4 py-1 font-medium transition-all`}>
                        {viewStatus ? viewStatus.charAt(0).toUpperCase() + viewStatus.slice(1) : '-'}
                      </Badge>
                    </div>
                  </div>
                  <div className="w-full min-w-0 space-y-2.5 text-sm bg-gradient-to-r from-slate-50 to-gray-50 dark:from-slate-900 dark:to-gray-900 p-4 rounded-lg">
                    <div className="flex items-start justify-between gap-4 min-w-0">
                      <span className="text-muted-foreground shrink-0">Employee ID</span>
                      <span className="font-medium min-w-0 text-right break-words">{viewEmployee.employeeId || '-'}</span>
                    </div>
                    <div className="flex items-start justify-between gap-4 min-w-0">
                      <span className="text-muted-foreground shrink-0">Email</span>
                      <span className="font-medium min-w-0 text-right break-words">{viewEmployee.email || '-'}</span>
                    </div>
                    <div className="flex items-start justify-between gap-4 min-w-0">
                      <span className="text-muted-foreground shrink-0">Department</span>
                      <div className="font-medium min-w-0 text-right break-words">
                        {viewRole.toLowerCase() === 'hr' || (viewDept && viewDept.includes(',')) || !viewDept ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300 text-sm font-semibold border border-blue-200 dark:border-blue-800">
                            No Dept
                          </span>
                        ) : (
                          <span>{viewDept}</span>
                        )}
                      </div>
                    </div>
                    {[
                      { label: 'Role', value: viewRole ? viewRole.charAt(0).toUpperCase() + viewRole.slice(1) : '-' },
                      { label: 'Designation', value: formatDesignation(viewEmployee.designation) || '-' },
                      { label: 'Phone', value: viewEmployee.phone || '-' },
                      { label: 'Alternate Phone Number', value: viewEmployee.alternatePhone || '-' },
                      { label: 'Joining Date', value: formatDisplayDate(viewEmployee.joiningDate) },
                      { label: 'Gender', value: viewGender ? viewGender.charAt(0).toUpperCase() + viewGender.slice(1) : '-' },
                      { label: 'Employee Type', value: viewType ? viewType.charAt(0).toUpperCase() + viewType.slice(1) : '-' },
                      { label: 'Resignation Date', value: formatDisplayDate(viewEmployee.resignationDate) },
                      { label: 'PAN Card', value: viewEmployee.panCard || '-' },
                      { label: 'Aadhar Card', value: viewEmployee.aadharCard || '-' },
                      {
                        label: 'Shift',
                        value: viewShift
                          ? viewShift.charAt(0).toUpperCase() + viewShift.slice(1).toLowerCase()
                          : '-'
                      },
                    ].map((field) => (
                      <div key={field.label} className="flex items-start justify-between gap-4 min-w-0">
                        <span className="text-muted-foreground shrink-0">{field.label}</span>
                        <span className="font-medium min-w-0 text-right break-words">{field.value}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <DialogContent className="border-2 border-[#000000]">
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">Confirm Delete</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this employee? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-gradient-to-r from-red-600 to-red-700 hover:from-red-700 hover:to-red-800"
              onClick={() => {
                if (employeeToDelete) {
                  handleDeleteEmployee(employeeToDelete.id);
                  setIsDeleteDialogOpen(false);
                }
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Export Dialog */}
      <Dialog open={isExportDialogOpen} onOpenChange={setIsExportDialogOpen}>
        <DialogContent className="sm:max-w-[500px] border-2 border-[#000000]">
          <DialogHeader>
            <DialogTitle>Export Employee Data</DialogTitle>
            <DialogDescription>
              Choose the format to export employee data
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {/* Export Filters */}
            <div className="grid grid-cols-1 gap-4 mb-4">
              <div>
                <Label htmlFor="export-status">Status</Label>
                <Select
                  value={exportFilters.status}
                  onValueChange={(value) => setExportFilters(prev => ({ ...prev, status: value }))}
                >
                  <SelectTrigger id="export-status" className="mt-1">
                    <SelectValue placeholder="Select Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                    <SelectItem value="ex-employee">Ex Employee</SelectItem>
                    <SelectItem value="new-joinee">New Joinee</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="export-department">Department</Label>
                <Select
                  value={exportFilters.department}
                  onValueChange={(value) => setExportFilters(prev => ({ ...prev, department: value }))}
                >
                  <SelectTrigger id="export-department" className="mt-1">
                    <SelectValue placeholder="Select Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Departments</SelectItem>
                    {departments
                      .filter((dept): dept is string => typeof dept === 'string' && dept.trim().length > 0)
                      .map((dept) => {
                        const cleanDept = dept.trim();
                        return (
                          <SelectItem key={cleanDept} value={cleanDept}>
                            {cleanDept}
                          </SelectItem>
                        );
                      })}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label htmlFor="export-role">Role</Label>
                <Select
                  value={exportFilters.role}
                  onValueChange={(value) => setExportFilters(prev => ({ ...prev, role: value }))}
                >
                  <SelectTrigger id="export-role" className="mt-1">
                    <SelectValue placeholder="Select Role" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Roles</SelectItem>
                    {user?.role !== 'admin' && user?.role !== 'hr' && (
                      <SelectItem value="admin">Admin</SelectItem>
                    )}
                    {user?.role !== 'hr' && (
                      <SelectItem value="hr">HR</SelectItem>
                    )}
                    <SelectItem value="manager">Manager</SelectItem>
                    <SelectItem value="team_lead">Team Lead</SelectItem>
                    <SelectItem value="employee">Employee</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Export Format Selection */}
            <div className="space-y-2">
              <Label className="text-sm font-medium">Export Format</Label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setExportType('csv')}
                  className={`p-4 rounded-lg border-2 transition-all ${exportType === 'csv'
                    ? 'border-green-600 bg-green-50 dark:bg-green-950'
                    : 'border-gray-200 hover:border-green-300 dark:border-gray-700'
                    }`}
                >
                  <div className="flex flex-col items-center gap-2">
                    <FileSpreadsheet className={`h-8 w-8 ${exportType === 'csv' ? 'text-green-600' : 'text-gray-400'}`} />
                    <span className={`font-semibold ${exportType === 'csv' ? 'text-green-600' : 'text-gray-600'}`}>
                      CSV
                    </span>
                    <span className="text-xs text-muted-foreground text-center">
                      Excel compatible
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setExportType('pdf')}
                  className={`p-4 rounded-lg border-2 transition-all ${exportType === 'pdf'
                    ? 'border-red-600 bg-red-50 dark:bg-red-950'
                    : 'border-gray-200 hover:border-red-300 dark:border-gray-700'
                    }`}
                >
                  <div className="flex flex-col items-center gap-2">
                    <FileText className={`h-8 w-8 ${exportType === 'pdf' ? 'text-red-600' : 'text-gray-400'}`} />
                    <span className={`font-semibold ${exportType === 'pdf' ? 'text-red-600' : 'text-gray-600'}`}>
                      PDF
                    </span>
                    <span className="text-xs text-muted-foreground text-center">
                      Print ready
                    </span>
                  </div>
                </button>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setIsExportDialogOpen(false);
                setExportType(null);
              }}
              disabled={isExporting}
            >
              Cancel
            </Button>
            <Button
              onClick={performExport}
              disabled={isExporting || !exportType}
              className={exportType === 'csv' ? 'bg-green-600 hover:bg-green-700' : exportType === 'pdf' ? 'bg-red-600 hover:bg-red-700' : ''}
            >
              {isExporting ? 'Exporting...' : exportType ? `Export ${exportType.toUpperCase()}` : 'Select Format'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div >
  );
}
