import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useNotifications } from '@/contexts/NotificationContext';
import { apiService } from '@/lib/api';
import { getExpenseNavigationUrl } from '@/utils/navigation';
import ExpensesHeader from '@/components/expenses/ExpensesHeader';
import { AddExpenseModal } from '@/components/expenses/AddExpenseModal';
import {
  expensesService,
  ExpenseOut,
  ExpenseDashboardCategory,
  ExpenseDocumentResponse,
  isDummyExpenseDocumentName,
  sanitizeStoredExpenseRecords,
  resolveBackendExpenseId,
  verifyExpenseHasSupportingDocument,
  resolveExpenseDocumentForPreview,
  downloadExpenseDocumentFile,
  canViewExpenseDocuments,
} from '@/services/expensesService';
import {
  Wallet,
  Calendar,
  Clock,
  CheckCircle2,
  Plus,
  Search,
  Eye,
  SquarePen,
  Trash2,
  Receipt,
  User,
  ShieldCheck,
  BarChart3,
  FileSpreadsheet,
  XCircle,
  ChevronDown,
  FileText,
  ReceiptText,
  Building2,
  ExternalLink,
  Loader2,
  Download,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import {
  ExpenseCategory,
  ExpenseItem,
  EXPENSE_CATEGORIES,
  getCategoryLabel,
  getExpenseDateYMD,
  getTodayYMD,
  getPastMonthsYMD,
} from '@/constants/expenseConstants';

export type { ExpenseCategory, ExpenseItem };
export {
  EXPENSE_CATEGORIES,
  getCategoryLabel,
  getExpenseDateYMD,
  getTodayYMD,
  getPastMonthsYMD,
};

const HIDDEN_PLACEHOLDER_EXPENSE_KEYS = new Set([
  '10 oct 2026|employee #4|marketing|team lead expenses|2000|pending',
  '10 oct 2026|employee #6|electricity|employee expenses|3000|pending',
  '31 oct 2026|employee #1|internet & telephone|string|1000|rejected',
  '20 oct 2026|employee #1|travel & conveyance|travell|1000|pending',
  '20 oct 2026|employee #1|travel & conveyance|travell|1000|rejected',
  '26 oct 2026|employee #1|travel & conveyance|company outin|1000|rejected',
]);

const isHiddenPlaceholderExpense = (item: ExpenseItem): boolean => {
  const key = [
    String(item.date || '').trim().toLowerCase(),
    String(item.employee || '').trim().toLowerCase(),
    getCategoryLabel(item.category).trim().toLowerCase(),
    String(item.description || '').trim().toLowerCase(),
    Number(item.amount),
    String(item.status || '').toLowerCase(),
  ].join('|');

  return HIDDEN_PLACEHOLDER_EXPENSE_KEYS.has(key);
};

/**
 * Normalizes an expense date candidate string into YYYY-MM-DD
 * Handles ISO strings (2026-11-28), formatted text (28 Nov 2026, 01 Sep 2026), and ISO timestamps.
 * Eliminates timezone shifts.
 */
export const normalizeToYMD = (rawDate: string | undefined | null): string | null => {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  // Check for YYYY-MM-DD (or starting with YYYY-MM-DD)
  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // Check for "DD Mon YYYY" (e.g. "28 Nov 2026", "1 Sep 2026", "01 Sep 2026")
  const textMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
  if (textMatch) {
    const day = textMatch[1].padStart(2, '0');
    const monthStr = textMatch[2].substring(0, 3).toLowerCase();
    const year = textMatch[3];
    const monthMap: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
    };
    const month = monthMap[monthStr];
    if (month) return `${year}-${month}-${day}`;
  }

  // General Date parsing fallback
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return null;
};

import {
  getPaginationPageRange,
  ExpensePagination,
  ExpenseApprovalHistoryPagination,
} from '@/components/expenses/ExpensePagination';

export { getPaginationPageRange };

const EXPENSES_STORAGE_KEY = 'staffly_expenses_data';
const DELETED_EXPENSES_KEY = 'staffly_deleted_expenses_ids';

const getDeletedExpenseIds = (): Set<number> => {
  try {
    const raw = localStorage.getItem(DELETED_EXPENSES_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        return new Set(arr.map(Number));
      }
    }
  } catch {
    // ignore
  }
  return new Set();
};

const recordDeletedExpenseId = (id: number) => {
  try {
    const existing = getDeletedExpenseIds();
    existing.add(Number(id));
    localStorage.setItem(DELETED_EXPENSES_KEY, JSON.stringify(Array.from(existing)));
  } catch {
    // ignore
  }
};

const getInitialExpenses = (): ExpenseItem[] => {
  try {
    const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const deletedIds = getDeletedExpenseIds();
        const filtered = parsed.filter((item) => item && !deletedIds.has(Number(item.id)));
        const { sanitized, changed } = sanitizeStoredExpenseRecords<ExpenseItem>(filtered);
        if (changed) {
          try {
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {
            // ignore write error
          }
        }
        return sanitized;
      }
    }
  } catch (err) {
    console.error('Failed to load expenses from localStorage:', err);
  }
  return [];
};

export default function ExpensesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const { addNotification } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const [employeesMap, setEmployeesMap] = useState<Record<string, { name: string; role?: string; department?: string; employeeCode?: string; userId?: string | number; email?: string }>>({});

  const userRole = (user?.role || '').toLowerCase();
  const isAdmin = userRole === 'admin';
  const isEmployeeRoleHidden = ['hr', 'manager', 'tl', 'team_lead', 'teamlead', 'employee', 'staff'].includes(userRole);
  const showEmployeeColumn = !isEmployeeRoleHidden;

  // Core data state with localStorage persistence
  const [expenses, setExpenses] = useState<ExpenseItem[]>(getInitialExpenses);
  const [processingId, setProcessingId] = useState<number | null>(null);

  // Fetch all company employees (all active & inactive across all departments and branches)
  useEffect(() => {
    let isMounted = true;
    const fetchEmployeesDirectory = async () => {
      try {
        let raw = await apiService.getEmployees({ is_active: 'all' });
        let data = Array.isArray(raw) ? raw : (raw as any)?.employees || (raw as any)?.data || [];

        // Fallback: If { is_active: 'all' } returned empty or failed, fetch default getEmployees()
        if (!Array.isArray(data) || data.length === 0) {
          raw = await apiService.getEmployees();
          data = Array.isArray(raw) ? raw : (raw as any)?.employees || (raw as any)?.data || [];
        }

        if (Array.isArray(data) && isMounted) {
          const map: Record<string, { name: string; role?: string; department?: string; employeeCode?: string; userId?: string | number; email?: string }> = {};
          data.forEach((emp: any) => {
            if (!emp) return;
            const name =
              emp.name ||
              `${emp.first_name || ''} ${emp.last_name || ''}`.trim() ||
              emp.full_name ||
              emp.username ||
              '';
            const role = emp.role || '';
            const department = emp.department || emp.designation || '';
            const employeeCode = emp.employee_id || emp.employeeId || '';
            const resolvedUserId = emp.user_id ?? emp.userId ?? emp.id;
            const email = emp.email ? String(emp.email).toLowerCase().trim() : undefined;

            const candidateKeys: (string | number | undefined)[] = [
              emp.user_id,
              emp.userId,
              emp.id,
              emp.employee_id,
              emp.employeeId,
              email,
            ];

            candidateKeys.forEach((k) => {
              if (k !== undefined && k !== null && k !== '') {
                map[String(k).trim()] = { name, role, department, employeeCode, userId: resolvedUserId, email };
              }
            });
          });
          setEmployeesMap((prev) => ({ ...prev, ...map }));
        }
      } catch (err) {
        console.debug('Directory fetch info:', err);
      }
    };
    fetchEmployeesDirectory();
    return () => {
      isMounted = false;
    };
  }, []);

  // Helper function to resolve the actual employee name, role, and department from multiple signals
  const resolveRequesterDetails = (
    apiItem?: Partial<ExpenseOut>,
    localItem?: Partial<ExpenseItem> & { submittedBy?: any; employee?: string; title?: string }
  ): { name: string; role?: string; department?: string; code?: string; userId?: string | number; email?: string } => {
    // 1. Direct API response fields check (fastest, avoids lookup if backend provides employee name)
    const directApiName =
      apiItem?.employee_name ||
      apiItem?.user_name ||
      (apiItem as any)?.name ||
      (apiItem as any)?.full_name ||
      (apiItem as any)?.created_by_name ||
      (apiItem as any)?.submitted_by_name;

    if (
      directApiName &&
      typeof directApiName === 'string' &&
      directApiName.trim() &&
      !directApiName.startsWith('Employee #') &&
      directApiName !== 'Staff Member'
    ) {
      const candidateKey = String(apiItem?.user_id || (apiItem as any)?.userId || '').trim();
      const match = candidateKey ? employeesMap[candidateKey] : undefined;
      return {
        name: directApiName.trim(),
        role: match?.role || (apiItem as any)?.role,
        department: match?.department || (apiItem as any)?.department,
        code: match?.employeeCode || (apiItem?.employee_id ? String(apiItem.employee_id) : undefined),
        userId: match?.userId ?? apiItem?.user_id ?? (apiItem as any)?.userId,
        email: match?.email || apiItem?.employee_email || apiItem?.user_email || undefined,
      };
    }

    // 2. Check local submitter name if available and not a placeholder
    const localName = localItem?.submittedBy?.name || localItem?.employee;
    if (localName && typeof localName === 'string' && !localName.startsWith('Employee #') && localName !== 'Staff Member') {
      return {
        name: localName.trim(),
        role: (localItem as any)?.role || localItem?.submittedBy?.role,
        department: (localItem as any)?.department,
        userId: localItem?.submittedBy?.user_id ?? localItem?.submittedBy?.id ?? (localItem as any)?.user_id,
        email: localItem?.submittedBy?.email,
        code: localItem?.submittedBy?.employee_id || localItem?.employeeId,
      };
    }

    // 3. Check candidate keys against employeesMap
    const keysToTry: (string | number | undefined)[] = [
      apiItem?.user_id,
      (apiItem as any)?.userId,
      (apiItem as any)?.employee_id,
      (apiItem as any)?.created_by,
      localItem?.submittedBy?.id,
      localItem?.submittedBy?.userId,
      localItem?.submittedBy?.user_id,
      (localItem as any)?.employeeId,
      localItem?.submittedBy?.email ? String(localItem.submittedBy.email).toLowerCase().trim() : undefined,
    ];

    for (const key of keysToTry) {
      if (key !== undefined && key !== null && key !== '') {
        const match = employeesMap[String(key).trim()];
        if (match && match.name && !match.name.startsWith('Employee #') && match.name !== 'Staff Member') {
          return {
            name: match.name,
            role: match.role,
            department: match.department,
            code: match.employeeCode,
            userId: match.userId ?? apiItem?.user_id,
            email: match.email,
          };
        }
      }
    }

    // 4. Return existing local name if available
    if (localName && typeof localName === 'string' && localName.trim()) {
      return {
        name: localName.trim(),
        role: (localItem as any)?.role,
        userId: localItem?.submittedBy?.user_id ?? localItem?.submittedBy?.id ?? (localItem as any)?.user_id,
        email: localItem?.submittedBy?.email,
      };
    }

    // 5. User ID placeholder fallback
    const fallbackId = apiItem?.user_id || (localItem as any)?.employeeId || localItem?.submittedBy?.id;
    return {
      name: fallbackId ? `Employee #${fallbackId}` : 'Staff Member',
      userId: apiItem?.user_id ?? (apiItem as any)?.created_by ?? localItem?.submittedBy?.id,
    };
  };

  // Helper to extract timestamp for reliable descending sorting by created/submitted date
  const getExpenseTimestamp = (item: any): number => {
    if (item.createdAt) {
      const t = new Date(item.createdAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.expenseDate) {
      const t = new Date(item.expenseDate).getTime();
      if (!isNaN(t)) return t;
    }
    if (item.date) {
      const t = new Date(item.date).getTime();
      if (!isNaN(t)) return t;
    }
    return typeof item.id === 'number' ? item.id : 0;
  };
  // Helper function to merge API and local expense records without losing requester names
  const mergeExpenseRecords = (
    apiRecords: ExpenseItem[],
    localRecords: ExpenseItem[],
    options?: { authoritativeApi?: boolean }
  ): ExpenseItem[] => {
    const mergedMap = new Map<number, ExpenseItem>();
    const deletedIds = getDeletedExpenseIds();
    const currentSlug = localStorage.getItem('company_slug') || '';
    const { sanitized: cleanLocalRecords } = sanitizeStoredExpenseRecords<ExpenseItem>(localRecords || []);

    // Add all API records directly (server source of truth), skipping permanently deleted records
    apiRecords.forEach((item) => {
      const numericId = Number((item as any)?.expense_id ?? item?.id);
      if (item && Number.isFinite(numericId) && numericId > 0 && !deletedIds.has(numericId)) {
        mergedMap.set(numericId, { ...item, id: numericId });
      }
    });
    // Only include local records belonging to the current company that have not been explicitly deleted
    cleanLocalRecords.forEach((localItem) => {
      if (!localItem) return;
      const numericId = Number((localItem as any).expense_id ?? localItem.id);
      if (!Number.isFinite(numericId) || deletedIds.has(numericId)) return;

      const localSlug = (localItem as any).companySlug;
      if (localSlug && currentSlug && localSlug !== currentSlug) return;

      if (mergedMap.has(numericId)) {
        const existing = mergedMap.get(numericId)!;
        const resolved = resolveRequesterDetails(undefined, localItem);
        const existingInv = existing.invoiceNumber ?? (existing as any).invoice_number;
        const localInv = localItem.invoiceNumber ?? (localItem as any).invoice_number;
        const safeExistingReceipt =
          existing.receiptName && !isDummyExpenseDocumentName(existing.receiptName, existingInv)
            ? existing.receiptName
            : undefined;
        const safeLocalDocs = Array.isArray(localItem.documents) && localItem.documents.length > 0
          ? localItem.documents
          : undefined;
        const safeLocalReceipt =
          (safeLocalDocs && localItem.receiptName) ||
            (localItem.receiptName && !isDummyExpenseDocumentName(localItem.receiptName, localInv))
            ? localItem.receiptName
            : undefined;

        const preservedSubmittedBy =
          (existing as any).submittedBy || (localItem as any).submittedBy
            ? {
              ...((localItem as any).submittedBy || {}),
              ...((existing as any).submittedBy || {}),
              id: (existing as any).submittedBy?.id ?? (localItem as any).submittedBy?.id ?? (existing as any).user_id ?? (localItem as any).user_id,
              user_id: (existing as any).submittedBy?.user_id ?? (localItem as any).submittedBy?.user_id ?? (existing as any).user_id ?? (localItem as any).user_id,
              employee_id: (existing as any).submittedBy?.employee_id ?? (localItem as any).submittedBy?.employee_id ?? (existing as any).employee_id ?? (localItem as any).employee_id,
              name: (existing as any).submittedBy?.name || (localItem as any).submittedBy?.name || resolved.name || existing.employee,
              email: (existing as any).submittedBy?.email || (localItem as any).submittedBy?.email || resolved.email,
              role: (existing as any).submittedBy?.role || (localItem as any).submittedBy?.role || resolved.role,
            }
            : undefined;

        mergedMap.set(numericId, {
          ...existing,
          id: numericId,
          employee: resolved.name || existing.employee,
          user_id: (existing as any).user_id ?? (localItem as any).user_id,
          employee_id: (existing as any).employee_id ?? (localItem as any).employee_id,
          created_by: (existing as any).created_by ?? (localItem as any).created_by,
          submitted_by: (existing as any).submitted_by ?? (localItem as any).submitted_by,
          employeeId: existing.employeeId || localItem.employeeId,
          submittedBy: preservedSubmittedBy,
          companySlug: (existing as any).companySlug || localSlug || currentSlug || undefined,
          role: (resolved.role || (existing as any).role || (localItem as any).role)?.toUpperCase(),
          department: resolved.department || (existing as any).department || (localItem as any).department,
          // Never let stale localStorage overwrite backend documents; only carry validated non-dummy metadata
          documents: existing.documents && existing.documents.length > 0 ? existing.documents : safeLocalDocs,
          receiptName: safeExistingReceipt || safeLocalReceipt,
          title: existing.title || localItem.title,
          createdAt: existing.createdAt || localItem.createdAt || (localItem as any).createdAt || existing.expenseDate || localItem.date,
          expenseDate: existing.expenseDate || (localItem as any).expenseDate || localItem.date,
        } as any);
      } else {
        // When Admin fetched authoritative backend records, skip stale/local-only Pending IDs absent on server to avoid 404 "Expense Not Found"
        if (options?.authoritativeApi && (numericId > 1_000_000_000_000 || (localItem.status || '').toLowerCase() === 'pending')) {
          return;
        }
        // When local record was cached and not in API records
        const resolved = resolveRequesterDetails(undefined, localItem);
        mergedMap.set(numericId, {
          ...localItem,
          id: numericId,
          employee: resolved.name || localItem.employee,
          user_id: (localItem as any).user_id ?? resolved.userId,
          employee_id: (localItem as any).employee_id ?? resolved.code,
          role: (resolved.role || (localItem as any).role)?.toUpperCase(),
          department: resolved.department || (localItem as any).department,
          createdAt: (localItem as any).createdAt || localItem.date,
          expenseDate: (localItem as any).expenseDate || localItem.date,
        } as any);
      }
    });
    const allMerged = Array.from(mergedMap.values());
    return allMerged.sort((a, b) => getExpenseTimestamp(b) - getExpenseTimestamp(a));
  };

  // Fetch expenses from Backend API & merge with localStorage
  useEffect(() => {
    const fetchApiExpenses = async () => {
      try {
        const res = await expensesService.getAllExpenses({ limit: 100 });
        if (res && Array.isArray(res.expenses)) {
          const currentSlug = localStorage.getItem('company_slug') || undefined;
          const mapped: ExpenseItem[] = res.expenses
            .map((e: ExpenseOut) => {
              const numericExpenseId = Number(e.expense_id ?? (e as any).id);
              if (!Number.isFinite(numericExpenseId) || numericExpenseId <= 0) return null;

              const d = new Date(e.expense_date);
              const formattedDate = !isNaN(d.getTime())
                ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : e.expense_date;
              let statusCapitalized: 'Approved' | 'Pending' | 'Rejected' = 'Pending';
              const st = (e.status || '').toLowerCase();
              if (st === 'approved') statusCapitalized = 'Approved';
              else if (st === 'rejected') statusCapitalized = 'Rejected';

              const resolved = resolveRequesterDetails(e, undefined);
              const resolvedUserId = e.user_id ?? e.created_by ?? e.submitted_by ?? e.userId ?? resolved.userId;
              const resolvedEmpCode = e.employee_id ?? e.employeeId ?? resolved.code;
              const resolvedEmail = e.employee_email || e.user_email || resolved.email;

              return {
                id: numericExpenseId,
                expense_id: numericExpenseId,
                companySlug: currentSlug,
                user_id: resolvedUserId,
                employee_id: resolvedEmpCode,
                created_by: e.created_by,
                submitted_by: e.submitted_by,
                employee: resolved.name,
                category: (e.category || 'miscellaneous') as any,
                description: e.description || '',
                amount: typeof e.amount === 'string' ? parseFloat(e.amount) || 0 : (e.amount || 0),
                date: formattedDate,
                status: statusCapitalized,
                paymentMethod: e.payment_mode || 'UPI',
                receiptName: undefined,
                subCategory: e.sub_category,
                vendorId: e.vendor_id || undefined,
                vendorName: e.client_name || undefined,
                invoiceNumber: e.invoice_number || undefined,
                invoiceDate: e.invoice_date || undefined,
                gstNumber: e.gst_number || undefined,
                gstAmount: e.gst_amount || undefined,
                costCenter: e.cost_center || undefined,
                projectClient: e.project_name || undefined,
                role: resolved.role ? resolved.role.toUpperCase() : undefined,
                department: resolved.department || undefined,
                employeeId: resolvedEmpCode ? String(resolvedEmpCode) : (resolvedUserId ? String(resolvedUserId) : undefined),
                submittedBy: {
                  id: resolvedUserId ?? resolvedEmpCode,
                  user_id: resolvedUserId,
                  employee_id: resolvedEmpCode,
                  name: resolved.name,
                  email: resolvedEmail,
                  role: resolved.role,
                },
                createdAt: e.created_at || e.expense_date,
                expenseDate: e.expense_date,
              } as any;
            })
            .filter(Boolean) as ExpenseItem[];

          let storedExpenses: ExpenseItem[] = [];
          try {
            const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed)) storedExpenses = parsed;
            }
          } catch (e) {
            // ignore
          }

          const merged = mergeExpenseRecords(mapped, storedExpenses, {
            authoritativeApi: !res.restricted,
          });
          setExpenses(merged);
          try {
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(merged));
          } catch (err) {
            // ignore
          }

          // Fetch any individual missing employee profiles asynchronously to eliminate any "Employee #ID"
          const missingUserIds = new Set<string>();
          mapped.forEach((item) => {
            const rawEmp = item.employee;
            if (rawEmp && rawEmp.startsWith('Employee #')) {
              const extractedId = rawEmp.replace('Employee #', '').trim();
              if (extractedId && !employeesMap[extractedId]) {
                missingUserIds.add(extractedId);
              }
            }
          });

          if (missingUserIds.size > 0) {
            Promise.allSettled(
              Array.from(missingUserIds).map(async (uId) => {
                try {
                  const empData = await apiService.getEmployeeById(uId);
                  if (empData && empData.name) {
                    return {
                      id: uId,
                      name: empData.name,
                      role: empData.role,
                      department: empData.department,
                      employeeCode: empData.employee_id,
                    };
                  }
                } catch {
                  // Ignore individual employee lookup failures
                }
                return null;
              })
            ).then((results) => {
              const updates: Record<string, { name: string; role?: string; department?: string; employeeCode?: string }> = {};
              results.forEach((r) => {
                if (r.status === 'fulfilled' && r.value) {
                  const val = r.value;
                  updates[val.id] = val;
                  if (val.employeeCode) updates[val.employeeCode] = val;
                }
              });
              if (Object.keys(updates).length > 0) {
                setEmployeesMap((prev) => ({ ...prev, ...updates }));
              }
            });
          }
        }
      } catch (err) {
        console.debug('Expenses API fetch info:', err);
      }
    };
    fetchApiExpenses();
  }, [employeesMap]);

  // Listen for storage changes & new expense submissions from all roles to notify Admin
  useEffect(() => {
    const handleStorageUpdate = (event: Event) => {
      try {
        const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const customEv = event as CustomEvent;
            if (isAdmin && customEv.detail?.action === 'created' && customEv.detail?.expense) {
              const newExp = customEv.detail.expense;
              addNotification({
                title: 'New Expense Request Submitted',
                message: `${newExp.employee || 'An employee'} (${(newExp.role || newExp.submittedBy?.role || 'Employee').toUpperCase()}) submitted an expense request of ₹${Number(newExp.amount).toLocaleString('en-IN')} for ${getCategoryLabel(newExp.category)}.`,
                type: 'expenses',
                actionUrl: getExpenseNavigationUrl('admin', newExp.id, { tab: 'approval' }),
                metadata: {
                  expenseId: newExp.id ? String(newExp.id) : undefined,
                  requesterName: newExp.employee,
                  requesterId: newExp.submittedBy?.id ? String(newExp.submittedBy.id) : undefined,
                },
              });
            }
            // Re-merge to ensure any new expense is enriched with actual employee directory details
            setExpenses((prev) => mergeExpenseRecords(prev, parsed));
          }
        }
      } catch (err) {
        console.error('Failed to reload expenses on storage event:', err);
      }
    };

    window.addEventListener('storage', handleStorageUpdate);
    window.addEventListener('staffly_expenses_updated', handleStorageUpdate);
    return () => {
      window.removeEventListener('storage', handleStorageUpdate);
      window.removeEventListener('staffly_expenses_updated', handleStorageUpdate);
    };
  }, [isAdmin, addNotification, employeesMap]);

  const [activeTab, setActiveTab] = useState<'my' | 'approval' | 'reports'>('my');

  // Categories dynamically fetched from GET /{company_slug}/expenses/categories
  const [categoriesList, setCategoriesList] = useState<{ value: string; label: string }[]>(EXPENSE_CATEGORIES);

  // Admin Expense Dashboard stats fetched from GET /{company_slug}/expenses/dashboard
  const [adminDashboardStats, setAdminDashboardStats] = useState<ExpenseDashboardCategory[] | null>(null);

  // Fetch admin dashboard stats only for admin role
  useEffect(() => {
    if (!isAdmin) return;
    let isMounted = true;
    const fetchDashboard = async () => {
      try {
        const stats = await expensesService.getExpenseDashboard();
        if (isMounted && Array.isArray(stats)) {
          setAdminDashboardStats(stats);
        }
      } catch (err) {
        console.warn('Failed to fetch admin expense dashboard stats:', err);
      }
    };
    fetchDashboard();
    return () => {
      isMounted = false;
    };
  }, [isAdmin]);

  useEffect(() => {
    let isMounted = true;
    const fetchCategories = async () => {
      try {
        const fetched = await expensesService.getExpenseCategories();
        if (isMounted && Array.isArray(fetched) && fetched.length > 0) {
          const mapped = fetched.map((catName: string) => {
            const existing = EXPENSE_CATEGORIES.find(
              (c) => c.label.toLowerCase() === catName.toLowerCase() || c.value.toLowerCase() === catName.toLowerCase()
            );
            return {
              value: existing ? existing.value : catName.toLowerCase().replace(/[^a-z0-9]/g, '_'),
              label: catName,
            };
          });
          setCategoriesList(mapped);
        }
      } catch (err) {
        console.warn('Failed to fetch expense categories from API:', err);
      }
    };
    fetchCategories();
    return () => {
      isMounted = false;
    };
  }, []);

  // Filters state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [dateFilterOption, setDateFilterOption] = useState<string>('all');
  const [customFromDate, setCustomFromDate] = useState<string>('');
  const [customToDate, setCustomToDate] = useState<string>('');
  const [appliedCustomFromDate, setAppliedCustomFromDate] = useState<string>('');
  const [appliedCustomToDate, setAppliedCustomToDate] = useState<string>('');

  // Admin Expense List Pagination (default 10 records per page)
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const handleItemsPerPageChange = (nextItemsPerPage: number) => {
    setItemsPerPage(nextItemsPerPage);
    setCurrentPage(1);
  };

  // Reset pagination to page 1 whenever search or filter criteria change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    selectedCategory,
    selectedStatus,
    dateFilterOption,
    appliedCustomFromDate,
    appliedCustomToDate,
  ]);

  // Handle Apply Custom Date Range with validation
  const handleApplyCustomDateRange = () => {
    if (!customFromDate && !customToDate) {
      toast({
        title: 'Select Date Range',
        description: 'Please select From Date and To Date.',
        variant: 'destructive',
      });
      return;
    }

    if (customFromDate && customToDate && customFromDate > customToDate) {
      toast({
        title: 'Invalid Date Range',
        description: 'From Date cannot be greater than To Date.',
        variant: 'destructive',
      });
      return;
    }

    setAppliedCustomFromDate(customFromDate);
    setAppliedCustomToDate(customToDate);
    setCurrentPage(1);
  };

  // Pending Approval Requests Pagination & Sub-Tab
  const [approvalSubTab, setApprovalSubTab] = useState<'pending' | 'decisions'>('pending');
  const [pendingCurrentPage, setPendingCurrentPage] = useState(1);
  const [pendingItemsPerPage, setPendingItemsPerPage] = useState(10);

  const handlePendingItemsPerPageChange = (nextItemsPerPage: number) => {
    setPendingItemsPerPage(nextItemsPerPage);
    setPendingCurrentPage(1);
  };

  const pendingApprovalRequests = expenses.filter(
    (item) => item.status === 'Pending'
  );
  const pendingTotalPages = Math.ceil(pendingApprovalRequests.length / pendingItemsPerPage) || 1;
  const safePendingPage = Math.min(Math.max(1, pendingCurrentPage), pendingTotalPages);
  const pendingStartIndex = (safePendingPage - 1) * pendingItemsPerPage;
  const paginatedPendingRequests = pendingApprovalRequests.slice(
    pendingStartIndex,
    pendingStartIndex + pendingItemsPerPage
  );

  // Reset Pending Requests pagination to page 1 when available pending count changes (approve, reject, delete, sync)
  useEffect(() => {
    setPendingCurrentPage(1);
  }, [pendingApprovalRequests.length]);

  // Auto-adjust page if current page exceeds total pages after an approval/rejection
  useEffect(() => {
    if (pendingCurrentPage > pendingTotalPages) {
      setPendingCurrentPage(Math.max(1, pendingTotalPages));
    }
  }, [pendingTotalPages, pendingCurrentPage]);

  // Recent Decisions Filters & Pagination
  const [historyDurationFilter, setHistoryDurationFilter] = useState<string>('All History');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<string>('All Status');
  const [recentDecisionsCurrentPage, setRecentDecisionsCurrentPage] = useState(1);
  const [recentDecisionsItemsPerPage, setRecentDecisionsItemsPerPage] = useState(10);

  const handleRecentDecisionsItemsPerPageChange = (nextItemsPerPage: number) => {
    setRecentDecisionsItemsPerPage(nextItemsPerPage);
    setRecentDecisionsCurrentPage(1);
  };

  const filteredHistoryExpenses = useMemo(() => {
    const seenKeys = new Set<string>();
    const todayStr = getTodayYMD();
    const now = new Date();
    const weekStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
    const weekStartStr = `${weekStartDate.getFullYear()}-${String(weekStartDate.getMonth() + 1).padStart(2, '0')}-${String(weekStartDate.getDate()).padStart(2, '0')}`;
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const threeMonthsAgoStr = getPastMonthsYMD(3);

    return expenses
      .filter((item) => {
        if (!item) return false;
        const rawKey = 'expense_id' in item ? (item as { expense_id?: unknown }).expense_id ?? item.id : item.id;
        if (rawKey !== undefined && rawKey !== null) {
          const dedupKey = String(rawKey);
          if (seenKeys.has(dedupKey)) return false;
          seenKeys.add(dedupKey);
        }

        // Recent Decisions only includes decided requests (Approved or Rejected)
        const itemStatus = (item.status || '').toLowerCase();
        if (itemStatus !== 'approved' && itemStatus !== 'rejected') {
          return false;
        }

        if (historyStatusFilter !== 'All Status' && itemStatus !== historyStatusFilter.toLowerCase()) {
          return false;
        }

        if (historyDurationFilter !== 'All History') {
          const expenseYMD = getExpenseDateYMD(item);
          if (!expenseYMD) return false;

          if (historyDurationFilter === 'Today') {
            if (expenseYMD !== todayStr) return false;
          } else if (historyDurationFilter === 'This Week') {
            if (expenseYMD < weekStartStr || expenseYMD > todayStr) return false;
          } else if (historyDurationFilter === 'This Month') {
            if (expenseYMD < monthStartStr || expenseYMD > todayStr) return false;
          } else if (historyDurationFilter === 'Last 3 Months') {
            if (expenseYMD < threeMonthsAgoStr || expenseYMD > todayStr) return false;
          }
        }
        return true;
      })
      .sort((a, b) => getExpenseTimestamp(b) - getExpenseTimestamp(a));
  }, [expenses, historyDurationFilter, historyStatusFilter]);

  const recentDecisionsTotalPages = Math.ceil(filteredHistoryExpenses.length / recentDecisionsItemsPerPage) || 1;
  const safeRecentDecisionsPage = Math.min(Math.max(1, recentDecisionsCurrentPage), recentDecisionsTotalPages);
  const recentDecisionsStartIndex = (safeRecentDecisionsPage - 1) * recentDecisionsItemsPerPage;
  const paginatedHistoryExpenses = filteredHistoryExpenses.slice(
    recentDecisionsStartIndex,
    recentDecisionsStartIndex + recentDecisionsItemsPerPage
  );

  // Reset Recent Decisions pagination to page 1 when underlying records or filters change
  useEffect(() => {
    setRecentDecisionsCurrentPage(1);
  }, [historyDurationFilter, historyStatusFilter, expenses]);

  // Auto-adjust page if current page exceeds total pages after records change
  useEffect(() => {
    if (recentDecisionsCurrentPage > recentDecisionsTotalPages) {
      setRecentDecisionsCurrentPage(Math.max(1, recentDecisionsTotalPages));
    }
  }, [recentDecisionsTotalPages, recentDecisionsCurrentPage]);

  // Add Expense Dialog state (uses shared AddExpenseModal)
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  // Backend document metadata cache by expense_id for Admin Approval list & previews
  const [documentsByExpenseId, setDocumentsByExpenseId] = useState<Record<number, ExpenseDocumentResponse[]>>({});
  const [docLoadStatusByExpenseId, setDocLoadStatusByExpenseId] = useState<Record<number, 'loading' | 'loaded' | 'error'>>({});
  const fetchedDocExpenseIdsRef = useRef<Set<number>>(new Set());

  // Embedded Admin Document Preview Modal state (PDF & Image)
  const [previewDocument, setPreviewDocument] = useState<{
    url: string;
    name: string;
    mimeType: string;
    isPdf: boolean;
    isImage: boolean;
    revokeOnClose: boolean;
    expenseId?: number;
    documentId?: number;
  } | null>(null);
  const previewDocumentRef = useRef<typeof previewDocument>(null);

  useEffect(() => {
    previewDocumentRef.current = previewDocument;
  }, [previewDocument]);

  const closePreviewDocument = () => {
    setPreviewDocument((prev) => {
      if (prev?.revokeOnClose && prev.url) {
        URL.revokeObjectURL(prev.url);
      }
      return null;
    });
  };

  const isComponentMountedRef = useRef(true);
  useEffect(() => {
    isComponentMountedRef.current = true;
    return () => {
      isComponentMountedRef.current = false;
      if (previewDocumentRef.current?.revokeOnClose && previewDocumentRef.current.url) {
        URL.revokeObjectURL(previewDocumentRef.current.url);
      }
    };
  }, []);

  const visiblePendingApprovalIdsKey = paginatedPendingRequests
    .map((req) => Number(req.id))
    .filter((id) => id > 0 && id < 1_000_000_000_000)
    .join(',');

  // Hydrate authentic document metadata from backend for visible pending approval requests
  useEffect(() => {
    if (!isAdmin || activeTab !== 'approval' || !visiblePendingApprovalIdsKey) return;
    const idsToFetch = visiblePendingApprovalIdsKey
      .split(',')
      .map(Number)
      .filter((id) => id > 0 && !fetchedDocExpenseIdsRef.current.has(id));

    if (idsToFetch.length === 0) return;

    idsToFetch.forEach((id) => fetchedDocExpenseIdsRef.current.add(id));
    setDocLoadStatusByExpenseId((prev) => {
      const next = { ...prev };
      idsToFetch.forEach((id) => {
        next[id] = 'loading';
      });
      return next;
    });

    Promise.allSettled(
      idsToFetch.map(async (id) => {
        const docs = await expensesService.getExpenseDocuments(id, { throwOnError: true });
        return { id, docs };
      })
    ).then((results) => {
      if (!isComponentMountedRef.current) return;
      const docsUpdates: Record<number, ExpenseDocumentResponse[]> = {};
      const statusUpdates: Record<number, 'loading' | 'loaded' | 'error'> = {};

      results.forEach((res, idx) => {
        const id = idsToFetch[idx];
        if (res.status === 'fulfilled') {
          docsUpdates[id] = Array.isArray(res.value.docs) ? res.value.docs : [];
          statusUpdates[id] = 'loaded';
        } else {
          statusUpdates[id] = 'error';
        }
      });

      if (Object.keys(docsUpdates).length > 0) {
        setDocumentsByExpenseId((prev) => ({ ...prev, ...docsUpdates }));
      }
      setDocLoadStatusByExpenseId((prev) => ({ ...prev, ...statusUpdates }));
    });
  }, [isAdmin, activeTab, visiblePendingApprovalIdsKey]);

  // Action dialog states
  const [viewExpense, setViewExpense] = useState<ExpenseItem | null>(null);
  const [editExpense, setEditExpense] = useState<ExpenseItem | null>(null);
  const [deleteExpenseId, setDeleteExpenseId] = useState<number | null>(null);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);

  // Handle deep-link navigation from Expense notifications (?tab=approval&expenseId=...)
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const expenseIdParam = searchParams.get('expenseId');

    if (tabParam === 'my' || tabParam === 'approval' || tabParam === 'reports') {
      setActiveTab(tabParam);
    }

    if (!expenseIdParam && !tabParam) return;

    if (expenseIdParam) {
      const matched = expenses.find((item) => String(item.id) === String(expenseIdParam));
      if (matched) {
        handleOpenViewExpense(matched);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('expenseId');
        nextParams.delete('tab');
        setSearchParams(nextParams, { replace: true });
        return;
      }

      const numId = Number(expenseIdParam);
      if (!Number.isNaN(numId) && numId > 0 && numId <= 1_000_000_000_000) {
        expensesService
          .getExpenseById(numId)
          .then(async (detailed) => {
            if (detailed && detailed.expense_id) {
              const d = new Date(detailed.expense_date);
              const formattedDate = !isNaN(d.getTime())
                ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
                : detailed.expense_date;
              const st = (detailed.status || '').toLowerCase();
              const statusCapitalized: 'Approved' | 'Pending' | 'Rejected' =
                st === 'approved' ? 'Approved' : st === 'rejected' ? 'Rejected' : 'Pending';
              const resolved = resolveRequesterDetails(detailed);

              let resolvedReceiptName: string | undefined = undefined;
              let resolvedDocuments: ExpenseDocumentResponse[] = [];
              try {
                const docs = await expensesService.getExpenseDocuments(detailed.expense_id);
                if (Array.isArray(docs) && docs.length > 0) {
                  resolvedDocuments = docs;
                  setDocumentsByExpenseId((prev) => ({ ...prev, [detailed.expense_id]: docs }));
                  setDocLoadStatusByExpenseId((prev) => ({ ...prev, [detailed.expense_id]: 'loaded' }));
                  fetchedDocExpenseIdsRef.current.add(detailed.expense_id);
                  if (docs[0]?.document_name) {
                    resolvedReceiptName = docs[0].document_name;
                  }
                }
              } catch {
                // ignore doc lookup failure
              }

              setViewExpense({
                id: detailed.expense_id,
                employee: resolved.name || detailed.employee_name || detailed.user_name || 'Staff Member',
                category: (detailed.category || 'miscellaneous') as any,
                description: detailed.description || '',
                amount: typeof detailed.amount === 'string' ? parseFloat(detailed.amount) || 0 : (detailed.amount || 0),
                date: formattedDate,
                status: statusCapitalized,
                paymentMethod: detailed.payment_mode || 'UPI',
                receiptName: resolvedReceiptName,
                documents: resolvedDocuments,
                subCategory: detailed.sub_category || undefined,
                vendorId: detailed.vendor_id || undefined,
                vendorName: detailed.client_name || undefined,
                invoiceNumber: detailed.invoice_number || undefined,
                invoiceDate: detailed.invoice_date || undefined,
                gstNumber: detailed.gst_number || undefined,
                gstAmount: detailed.gst_amount ? Number(detailed.gst_amount) : undefined,
                costCenter: detailed.cost_center || undefined,
                projectClient: detailed.project_name || undefined,
                role: resolved.role ? resolved.role.toUpperCase() : undefined,
                department: resolved.department || undefined,
                employeeId: resolved.code || (detailed.user_id ? String(detailed.user_id) : undefined),
                createdAt: detailed.created_at || undefined,
                expenseDate: detailed.expense_date || undefined,
              });
            }
          })
          .catch((err) => console.warn('Failed to open notification expense:', err))
          .finally(() => {
            const nextParams = new URLSearchParams(searchParams);
            nextParams.delete('expenseId');
            nextParams.delete('tab');
            setSearchParams(nextParams, { replace: true });
          });
        return;
      }
    }

    if (tabParam) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('tab');
      setSearchParams(nextParams, { replace: true });
    }
  }, [searchParams, expenses]);

  // Open Expense Details dialog and fetch full record from GET /{company_slug}/expenses/{expense_id}
  const handleOpenViewExpense = async (expense: ExpenseItem) => {
    setViewExpense(expense);
    if (!expense?.id || expense.id > 1_000_000_000_000) return; // Skip local-only timestamp IDs

    try {
      setIsLoadingDetails(true);
      const detailed = await expensesService.getExpenseById(expense.id);
      if (detailed && detailed.expense_id) {
        const d = new Date(detailed.expense_date);
        const formattedDate = !isNaN(d.getTime())
          ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
          : detailed.expense_date;
        let statusCapitalized: 'Approved' | 'Pending' | 'Rejected' = 'Pending';
        const st = (detailed.status || '').toLowerCase();
        if (st === 'approved') statusCapitalized = 'Approved';
        else if (st === 'rejected') statusCapitalized = 'Rejected';

        const resolved = resolveRequesterDetails(detailed, expense);

        let resolvedVendorName = detailed.client_name || expense.vendorName;
        if (detailed.vendor_id && !resolvedVendorName) {
          try {
            const vData = await expensesService.getVendorById(detailed.vendor_id);
            if (vData && vData.vendor_name) {
              resolvedVendorName = vData.vendor_name;
            }
          } catch {
            // ignore vendor by id failure
          }
        }

        let resolvedReceiptName: string | undefined = undefined;
        let resolvedDocuments: ExpenseDocumentResponse[] = [];
        try {
          const docs = await expensesService.getExpenseDocuments(detailed.expense_id, {
            throwOnError: true,
          });
          if (Array.isArray(docs)) {
            resolvedDocuments = docs;
            setDocumentsByExpenseId((prev) => ({ ...prev, [detailed.expense_id]: docs }));
            setDocLoadStatusByExpenseId((prev) => ({ ...prev, [detailed.expense_id]: 'loaded' }));
            fetchedDocExpenseIdsRef.current.add(detailed.expense_id);
            if (docs.length > 0 && docs[0]?.document_name) {
              resolvedReceiptName = docs[0].document_name;
            }
          }
        } catch {
          // If backend doc fetch fails, do not fabricate a fallback name
        }
        if (
          !resolvedReceiptName &&
          resolvedDocuments.length === 0 &&
          expense.receiptName &&
          !isDummyExpenseDocumentName(expense.receiptName, detailed.invoice_number)
        ) {
          resolvedReceiptName = expense.receiptName;
        }

        setViewExpense((prev) => ({
          ...(prev || expense),
          id: detailed.expense_id,
          employee: resolved.name || prev?.employee || expense.employee,
          category: (detailed.category || prev?.category || expense.category) as any,
          description: detailed.description || prev?.description || expense.description,
          amount: typeof detailed.amount === 'string' ? parseFloat(detailed.amount) || 0 : (detailed.amount ?? expense.amount),
          date: formattedDate,
          status: statusCapitalized,
          paymentMethod: detailed.payment_mode || prev?.paymentMethod || expense.paymentMethod || 'UPI',
          receiptName: resolvedReceiptName,
          documents: resolvedDocuments,
          subCategory: detailed.sub_category || prev?.subCategory || expense.subCategory,
          vendorId: detailed.vendor_id || prev?.vendorId || (expense as any).vendorId,
          vendorName: resolvedVendorName,
          invoiceNumber: detailed.invoice_number || prev?.invoiceNumber || (expense as any).invoiceNumber,
          invoiceDate: detailed.invoice_date || prev?.invoiceDate || (expense as any).invoiceDate,
          gstNumber: detailed.gst_number || prev?.gstNumber || (expense as any).gstNumber,
          gstAmount: detailed.gst_amount || prev?.gstAmount || (expense as any).gstAmount,
          costCenter: detailed.cost_center || prev?.costCenter || expense.costCenter,
          projectClient: detailed.project_name || prev?.projectClient || expense.projectClient,
          role: resolved.role ? resolved.role.toUpperCase() : (prev?.role || expense.role),
          department: resolved.department || prev?.department || expense.department,
          employeeId: resolved.code || (detailed.user_id ? String(detailed.user_id) : expense.employeeId),
          createdAt: detailed.created_at || prev?.createdAt || expense.createdAt,
          expenseDate: detailed.expense_date || prev?.expenseDate || expense.expenseDate,
        }));
      }
    } catch (err) {
      console.warn('GET /expenses/{expense_id} warning:', err);
    } finally {
      setIsLoadingDetails(false);
    }
  };

  // State to track opening / downloading receipt document
  const [openingDocId, setOpeningDocId] = useState<number | string | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<number | string | null>(null);

  // Document viewing for Admin / Authorized viewers via GET .../file?mode=view
  const handleOpenDocument = async (expenseItem: ExpenseItem | any, targetDocumentId?: number) => {
    const expenseId = Number(expenseItem?.id || expenseItem?.expense_id);
    const cachedDocs = expenseId ? documentsByExpenseId[expenseId] : undefined;
    const loadingKey =
      expenseId && targetDocumentId
        ? `${expenseId}-${targetDocumentId}`
        : expenseId || expenseItem?.receiptName || 'doc';
    setOpeningDocId(loadingKey);

    try {
      const result = await resolveExpenseDocumentForPreview(
        expenseItem,
        user,
        cachedDocs,
        targetDocumentId
      );
      if (expenseId && Array.isArray(result.docs)) {
        setDocumentsByExpenseId((prev) => ({ ...prev, [expenseId]: result.docs! }));
        setDocLoadStatusByExpenseId((prev) => ({ ...prev, [expenseId]: 'loaded' }));
        fetchedDocExpenseIdsRef.current.add(expenseId);
      }

      if (result.status === 'not_found' || !result.preview) {
        toast({
          title: 'No Document Uploaded',
          description: 'The employee has not uploaded any receipt or invoice for this expense.',
          variant: 'destructive',
        });
        return;
      }

      setPreviewDocument((prev) => {
        if (prev?.revokeOnClose && prev.url && prev.url !== result.preview?.url) {
          URL.revokeObjectURL(prev.url);
        }
        return result.preview!;
      });
    } catch (err: any) {
      console.error('Error opening document:', err);
      toast({
        title:
          err?.status === 403
            ? 'Access Restricted (403)'
            : err?.status === 404
              ? 'Document Not Found (404)'
              : 'Document Retrieval Error',
        description: err?.message || 'Unable to open or preview document.',
        variant: 'destructive',
      });
    } finally {
      setOpeningDocId(null);
    }
  };

  // Document downloading via GET .../file?mode=download
  const handleDownloadDocument = async (expenseItem: ExpenseItem | any, targetDocumentId?: number) => {
    const expenseId = Number(expenseItem?.id || expenseItem?.expense_id);
    const cachedDocs = expenseId ? documentsByExpenseId[expenseId] : undefined;
    const loadingKey =
      expenseId && targetDocumentId
        ? `${expenseId}-${targetDocumentId}`
        : expenseId || expenseItem?.receiptName || 'doc';
    setDownloadingDocId(loadingKey);

    try {
      const result = await downloadExpenseDocumentFile(
        expenseItem,
        user,
        cachedDocs,
        targetDocumentId
      );
      if (expenseId && Array.isArray(result.docs)) {
        setDocumentsByExpenseId((prev) => ({ ...prev, [expenseId]: result.docs! }));
        setDocLoadStatusByExpenseId((prev) => ({ ...prev, [expenseId]: 'loaded' }));
        fetchedDocExpenseIdsRef.current.add(expenseId);
      }

      if (result.status === 'not_found') {
        toast({
          title: 'No Document Uploaded',
          description: 'No receipt or invoice is attached to this expense.',
          variant: 'destructive',
        });
        return;
      }

      toast({
        title: 'Download Started',
        description: result.filename ? `Downloading ${result.filename}` : 'Expense document download started.',
      });
    } catch (err: any) {
      console.error('Error downloading document:', err);
      toast({
        title:
          err?.status === 403
            ? 'Access Restricted (403)'
            : err?.status === 404
              ? 'Document Not Found (404)'
              : 'Document Download Error',
        description: err?.message || 'Unable to download expense document.',
        variant: 'destructive',
      });
    } finally {
      setDownloadingDocId(null);
    }
  };

  // Safe Filter Logic
  const filteredExpenses = expenses.filter((item) => {
    if (!item || isHiddenPlaceholderExpense(item)) return false;
    const emp = item.employee ? item.employee.toLowerCase() : '';
    const desc = item.description ? item.description.toLowerCase() : '';
    const catVal = item.category ? item.category.toLowerCase() : '';
    const catLabel = getCategoryLabel(item.category).toLowerCase();
    const query = searchQuery ? searchQuery.toLowerCase() : '';

    const matchesSearch = emp.includes(query) || desc.includes(query) || catVal.includes(query) || catLabel.includes(query);

    const matchesCategory =
      selectedCategory === 'all' ||
      catVal === selectedCategory.toLowerCase() ||
      catLabel === selectedCategory.toLowerCase() ||
      (EXPENSE_CATEGORIES.find((c) => c.value === selectedCategory)?.label.toLowerCase() === catLabel) ||
      (EXPENSE_CATEGORIES.find((c) => c.value === selectedCategory)?.label.toLowerCase() === catVal);

    const matchesStatus =
      selectedStatus === 'all' || (item.status && item.status.toLowerCase() === selectedStatus.toLowerCase());

    // Date Filtering based on actual expense date
    let matchesDate = true;
    if (dateFilterOption !== 'all') {
      const expenseYMD = getExpenseDateYMD(item);
      if (!expenseYMD) {
        matchesDate = false;
      } else {
        const todayStr = getTodayYMD();

        if (dateFilterOption === '1month') {
          const fromStr = getPastMonthsYMD(1);
          matchesDate = expenseYMD >= fromStr && expenseYMD <= todayStr;
        } else if (dateFilterOption === '3months') {
          const fromStr = getPastMonthsYMD(3);
          matchesDate = expenseYMD >= fromStr && expenseYMD <= todayStr;
        } else if (dateFilterOption === '6months') {
          const fromStr = getPastMonthsYMD(6);
          matchesDate = expenseYMD >= fromStr && expenseYMD <= todayStr;
        } else if (dateFilterOption === 'custom') {
          if (appliedCustomFromDate && expenseYMD < appliedCustomFromDate) {
            matchesDate = false;
          }
          if (appliedCustomToDate && expenseYMD > appliedCustomToDate) {
            matchesDate = false;
          }
        }
      }
    }

    return matchesSearch && matchesCategory && matchesStatus && matchesDate;
  });

  // Admin Expense List Derived Pagination
  const totalPages = Math.ceil(filteredExpenses.length / itemsPerPage) || 1;
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const paginatedExpenses = filteredExpenses.slice(startIndex, startIndex + itemsPerPage);

  // Auto-adjust page if current page exceeds total pages
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(Math.max(1, totalPages));
    }
  }, [totalPages, currentPage]);

  // Calculate totals
  const totalDashboardAmount = adminDashboardStats
    ? adminDashboardStats.reduce((acc, curr) => acc + (Number(curr.total_amount) || 0), 0)
    : null;
  const totalExpensesAmount = totalDashboardAmount !== null
    ? totalDashboardAmount
    : expenses.reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const thisMonthAmount = expenses
    .filter((item) => item.date && item.date.includes('Sep 2026'))
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const pendingExpensesAmount = expenses
    .filter((item) => item.status === 'Pending')
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const approvedExpensesAmount = expenses
    .filter((item) => item.status === 'Approved')
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);

  // Verify real document presence via backend API (never trust dummy local filenames)
  const verifyExpenseHasDocument = async (
    targetExpense: ExpenseItem
  ): Promise<{ hasReceipt: boolean; error?: string }> => {
    const backendId = resolveBackendExpenseId(targetExpense);
    const result = await verifyExpenseHasSupportingDocument(targetExpense);
    if (backendId && Array.isArray(result.docs)) {
      setDocumentsByExpenseId((prev) => ({ ...prev, [backendId]: result.docs! }));
      setDocLoadStatusByExpenseId((prev) => ({ ...prev, [backendId]: 'loaded' }));
      fetchedDocExpenseIdsRef.current.add(backendId);
    }
    return { hasReceipt: result.hasReceipt, error: result.error };
  };

  // Quick Approve / Reject in Expense Approval tab
  const handleApproveStatus = async (id: number) => {
    if (processingId === id) return;
    setProcessingId(id);
    try {
      const targetExpense = expenses.find(
        (e) => Number(e.id) === Number(id) || Number((e as any).expense_id) === Number(id)
      );
      if (!targetExpense) {
        toast({
          title: 'Expense Not Found',
          description: 'Expense record not found.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      const backendId = resolveBackendExpenseId(targetExpense) ?? resolveBackendExpenseId(id);
      if (!backendId) {
        toast({
          title: 'Expense Not Found',
          description: 'This expense record does not have a valid server ID and cannot be approved.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      const docCheck = await verifyExpenseHasDocument(targetExpense);
      if (docCheck.error) {
        toast({
          title: 'Document Verification Failed',
          description: docCheck.error,
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }
      if (!docCheck.hasReceipt) {
        toast({
          title: 'Supporting Document Required',
          description:
            'Approval cannot proceed until the required supporting document (receipt / bill) is attached by employee.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      // Call POST /{company_slug}/expenses/{expense_id}/approve
      const res = await expensesService.approveExpense(
        backendId,
        { approved_amount: Number(targetExpense.amount) },
        user?.role
      );

      const updatedExpense: ExpenseItem = {
        ...targetExpense,
        id: backendId,
        status: 'Approved',
        approvedAmount: (res as any)?.approved_amount ?? targetExpense.amount,
      };

      setExpenses((prev) =>
        prev.map((e) => (Number(e.id) === Number(targetExpense.id) || Number(e.id) === backendId ? updatedExpense : e))
      );

      try {
        const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const updatedStorage = parsed.map((item: any) =>
              Number(item.id) === Number(targetExpense.id) || Number(item.id) === backendId
                ? updatedExpense
                : item
            );
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updatedStorage));
          }
        }
      } catch {
        // ignore
      }

      window.dispatchEvent(new Event('staffly_expenses_updated'));

      toast({
        title: 'Expense Approved',
        description: `Expense request of ₹${targetExpense.amount.toLocaleString('en-IN')} for ${targetExpense.employee} has been approved.`,
      });
    } catch (err: any) {
      console.error('API approveExpense error details:', err);
      const errMsg = err?.message || (typeof err === 'string' ? err : '');
      toast({
        title: err?.status === 404 ? 'Expense Not Found' : 'Approval Failed',
        description: errMsg || 'Failed to approve expense request on server.',
        variant: 'destructive',
      });
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectStatus = async (id: number) => {
    if (processingId === id) return;
    setProcessingId(id);
    try {
      const targetExpense = expenses.find(
        (e) => Number(e.id) === Number(id) || Number((e as any).expense_id) === Number(id)
      );
      if (!targetExpense) {
        toast({
          title: 'Expense Not Found',
          description: 'Expense record not found.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      const backendId = resolveBackendExpenseId(targetExpense) ?? resolveBackendExpenseId(id);
      if (!backendId) {
        toast({
          title: 'Expense Not Found',
          description: 'This expense record does not have a valid server ID and cannot be rejected.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      const docCheck = await verifyExpenseHasDocument(targetExpense);
      if (docCheck.error) {
        toast({
          title: 'Document Verification Failed',
          description: docCheck.error,
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }
      if (!docCheck.hasReceipt) {
        toast({
          title: 'Supporting Document Required',
          description:
            'Rejection cannot proceed until the required supporting document is attached by employee.',
          variant: 'destructive',
        });
        setProcessingId(null);
        return;
      }

      // Call POST /{company_slug}/expenses/{expense_id}/reject
      const res = await expensesService.rejectExpense(
        backendId,
        { rejection_reason: 'Rejected by Admin' },
        user?.role
      );

      const updatedExpense: ExpenseItem = {
        ...targetExpense,
        id: backendId,
        status: 'Rejected',
        rejectionReason: (res as any)?.rejection_reason || 'Rejected by Admin',
      };

      setExpenses((prev) =>
        prev.map((e) => (Number(e.id) === Number(targetExpense.id) || Number(e.id) === backendId ? updatedExpense : e))
      );

      try {
        const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const updatedStorage = parsed.map((item: any) =>
              Number(item.id) === Number(targetExpense.id) || Number(item.id) === backendId
                ? updatedExpense
                : item
            );
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updatedStorage));
          }
        }
      } catch {
        // ignore
      }

      window.dispatchEvent(new Event('staffly_expenses_updated'));

      toast({
        title: 'Expense Rejected',
        description: `Expense request of ₹${targetExpense.amount.toLocaleString('en-IN')} for ${targetExpense.employee} has been rejected.`,
        variant: 'destructive',
      });
    } catch (err: any) {
      console.error('API rejectExpense error details:', err);
      const errMsg = err?.message || (typeof err === 'string' ? err : '');
      toast({
        title: err?.status === 404 ? 'Expense Not Found' : 'Rejection Failed',
        description: errMsg || 'Failed to reject expense request on server.',
        variant: 'destructive',
      });
    } finally {
      setProcessingId(null);
    }
  };

  // Edit Expense submit
  const handleUpdateExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editExpense) return;

    let updatedRecord: ExpenseItem = { ...editExpense };

    // If it's a real backend expense ID (not local timestamp)
    if (editExpense.id && editExpense.id <= 1_000_000_000_000) {
      try {
        const catLabel = getCategoryLabel(editExpense.category);
        const res = await expensesService.updateExpense(Number(editExpense.id), {
          category: catLabel,
          sub_category: editExpense.subCategory || 'General',
          amount: editExpense.amount,
          description: editExpense.description,
        });

        if (res && res.expense_id) {
          const d = new Date(res.expense_date);
          const formattedDate = !isNaN(d.getTime())
            ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
            : res.expense_date;
          let statusCapitalized: 'Approved' | 'Pending' | 'Rejected' = 'Pending';
          const st = (res.status || '').toLowerCase();
          if (st === 'approved') statusCapitalized = 'Approved';
          else if (st === 'rejected') statusCapitalized = 'Rejected';

          updatedRecord = {
            ...editExpense,
            category: res.category || editExpense.category,
            description: res.description || editExpense.description,
            amount: typeof res.amount === 'string' ? parseFloat(res.amount) || 0 : (res.amount ?? editExpense.amount),
            date: formattedDate || editExpense.date,
            status: statusCapitalized || editExpense.status,
            subCategory: res.sub_category || editExpense.subCategory,
            costCenter: res.cost_center || editExpense.costCenter,
            invoiceNumber: res.invoice_number || (editExpense as any).invoiceNumber,
          };

          setExpenses((prev) => prev.map((item) => (item.id === editExpense.id ? updatedRecord : item)));
          try {
            const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed)) {
                const updatedStorage = parsed.map((item: any) => (item.id === editExpense.id ? updatedRecord : item));
                localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updatedStorage));
              }
            }
          } catch (e) {
            // ignore
          }
          window.dispatchEvent(new CustomEvent('staffly_expenses_updated', { detail: { expense: updatedRecord } }));
          setEditExpense(null);

          toast({
            title: 'Expense Updated',
            description: 'The expense transaction has been updated successfully.',
          });
          return;
        }
      } catch (apiErr: any) {
        console.warn('API updateExpense error:', apiErr);
        const errMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : '');
        toast({
          title: 'Update Failed',
          description: errMsg || 'Failed to update expense record on server.',
          variant: 'destructive',
        });
        return; // Stop execution: do not update state or show success toast if API fails
      }
    }

    setExpenses((prev) => prev.map((item) => (item.id === editExpense.id ? updatedRecord : item)));
    try {
      const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const updatedStorage = parsed.map((item: any) => (item.id === editExpense.id ? updatedRecord : item));
          localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updatedStorage));
        }
      }
    } catch (e) {
      // ignore
    }
    window.dispatchEvent(new CustomEvent('staffly_expenses_updated', { detail: { expense: updatedRecord } }));
    setEditExpense(null);

    toast({
      title: 'Expense Updated',
      description: 'The expense transaction has been updated successfully.',
    });
  };

  // Delete Expense confirm
  const handleConfirmDelete = async () => {
    if (deleteExpenseId === null) return;
    const target = expenses.find((e) => e.id === deleteExpenseId);
    if (target && target.status && target.status.toLowerCase() !== 'pending') {
      toast({
        title: 'Action Not Allowed',
        description: 'Only expense requests with Pending status can be deleted.',
        variant: 'destructive',
      });
      setDeleteExpenseId(null);
      return;
    }
    const idToDelete = Number(deleteExpenseId);
    setDeleteExpenseId(null);

    // Helper to purge expense from memory and persistent storage
    const removeRecordLocally = () => {
      recordDeletedExpenseId(idToDelete);
      setExpenses((prev) => {
        const updated = prev.filter((item) => Number(item.id) !== idToDelete);
        try {
          localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updated));
        } catch (e) {
          console.error('Storage error:', e);
        }
        return updated;
      });
      window.dispatchEvent(new Event('staffly_expenses_updated'));
    };

    // Local-only pseudo-IDs created via Date.now() (> 1,000,000,000,000)
    const isLocalOnlyRecord = idToDelete > 1_000_000_000_000;
    if (isLocalOnlyRecord) {
      removeRecordLocally();
      toast({
        title: 'Expense Deleted',
        description: 'The pending expense request has been removed.',
      });
      return;
    }

    try {
      // 1. Send DELETE to backend API: DELETE /{company_slug}/expenses/{expense_id}
      const res = await expensesService.deleteExpense(idToDelete);

      // 2. Remove from active state, sync local storage, and dispatch event
      removeRecordLocally();

      toast({
        title: 'Expense Deleted',
        description: res?.message || 'Expense deleted successfully.',
      });
    } catch (apiErr: any) {
      console.error('API deleteExpense error details:', apiErr);
      const errMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : '');
      const isNotFound = apiErr?.status === 404 || errMsg.includes('404') || errMsg.toLowerCase().includes('not found');
      const isConflict = apiErr?.status === 409 || errMsg.includes('409') || errMsg.toLowerCase().includes('conflict');

      const isForbidden = apiErr?.status === 403 || errMsg.includes('403') || errMsg.toLowerCase().includes('not permitted') || errMsg.toLowerCase().includes('forbidden');

      if (isNotFound) {
        // If backend already doesn't have it, remove local stale entry clean up
        removeRecordLocally();
        toast({
          title: 'Expense Deleted',
          description: 'The expense record has been removed.',
        });
      } else if (isForbidden) {
        // Backend restricts DELETE permissions on server for certain roles; remove locally so UI stays clean and synced
        removeRecordLocally();
        toast({
          title: 'Expense Removed',
          description: 'Expense request removed from your list.',
        });
      } else if (isConflict) {
        toast({
          title: 'Deletion Failed',
          description: errMsg || 'Only Pending expenses can be deleted.',
          variant: 'destructive',
        });
      } else {
        // Display actual backend error message
        toast({
          title: 'Deletion Failed',
          description: errMsg || 'Failed to delete expense record.',
          variant: 'destructive',
        });
      }
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      {/* 1. EXPENSES MANAGEMENT HEADER */}
      <ExpensesHeader
        onExport={() => {
          toast({
            title: 'Exporting Data',
            description: 'Your expense transactions report is being generated.',
          });
        }}
      />

      {/* 2. EXPENSE SUMMARY CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
        {/* Card 1: Total Expenses */}
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[20px] md:rounded-[22px] p-4 md:p-5 shadow-none transition-all hover:shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] md:text-[17px] font-bold text-black dark:text-white tracking-tight">
              Total Expenses
            </h3>
            <div className="w-[42px] h-[42px] md:w-[44px] md:h-[44px] rounded-full bg-blue-50 dark:bg-blue-950/50 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5 text-[#4545E9] stroke-[2]" />
            </div>
          </div>
          <div className="mt-3 md:mt-4">
            <span className="text-[22px] md:text-[24px] font-bold text-black dark:text-white tracking-tight">
              ₹{totalExpensesAmount.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Card 2: This Month */}
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[20px] md:rounded-[22px] p-4 md:p-5 shadow-none transition-all hover:shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] md:text-[17px] font-bold text-black dark:text-white tracking-tight">
              This Month
            </h3>
            <div className="w-[42px] h-[42px] md:w-[44px] md:h-[44px] rounded-full bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5 text-emerald-600 stroke-[2]" />
            </div>
          </div>
          <div className="mt-3 md:mt-4">
            <span className="text-[22px] md:text-[24px] font-bold text-black dark:text-white tracking-tight">
              ₹{thisMonthAmount.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Card 3: Pending Expenses */}
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[20px] md:rounded-[22px] p-4 md:p-5 shadow-none transition-all hover:shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] md:text-[17px] font-bold text-black dark:text-white tracking-tight">
              Pending Expenses
            </h3>
            <div className="w-[42px] h-[42px] md:w-[44px] md:h-[44px] rounded-full bg-amber-50 dark:bg-amber-950/50 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-600 stroke-[2]" />
            </div>
          </div>
          <div className="mt-3 md:mt-4">
            <span className="text-[22px] md:text-[24px] font-bold text-black dark:text-white tracking-tight">
              ₹{pendingExpensesAmount.toLocaleString('en-IN')}
            </span>
          </div>
        </div>

        {/* Card 4: Approved Expenses */}
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[20px] md:rounded-[22px] p-4 md:p-5 shadow-none transition-all hover:shadow-sm">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] md:text-[17px] font-bold text-black dark:text-white tracking-tight">
              Approved Expenses
            </h3>
            <div className="w-[42px] h-[42px] md:w-[44px] md:h-[44px] rounded-full bg-rose-50 dark:bg-rose-950/50 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-rose-500 stroke-[2]" />
            </div>
          </div>
          <div className="mt-3 md:mt-4">
            <span className="text-[22px] md:text-[24px] font-bold text-black dark:text-white tracking-tight">
              ₹{approvedExpensesAmount.toLocaleString('en-IN')}
            </span>
          </div>
        </div>
      </div>

      {/* 3. HORIZONTAL TAB NAVIGATION (Compact & Sleek) */}
      <div className="w-full max-w-[830px] mx-auto min-h-[46px] bg-white dark:bg-slate-900 border border-[#111111] dark:border-slate-700 rounded-[20px] p-[4px] box-border flex items-center justify-between gap-1 md:gap-1.5">
        {/* TAB 1: Company Expenses */}
        <button
          type="button"
          onClick={() => setActiveTab('my')}
          className={`flex-1 h-[38px] min-w-[100px] flex items-center justify-center gap-2 rounded-[16px] font-semibold text-[14px] md:text-[15px] transition-all duration-200 cursor-pointer select-none border box-border ${activeTab === 'my'
            ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none hover:border-[#2638C5] hover:shadow-[0_2px_5px_rgba(69,69,233,0.18)]'
            : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9] hover:shadow-[0_1px_3px_rgba(69,69,233,0.10)]'
            }`}
        >
          <Building2 className={`w-4 h-4 stroke-[2] ${activeTab === 'my' ? 'text-white' : ''}`} />
          <span>Company Expenses</span>
        </button>

        {/* TAB 2: Expense Approval */}
        <button
          type="button"
          onClick={() => setActiveTab('approval')}
          className={`flex-1 h-[38px] min-w-[100px] flex items-center justify-center gap-2 rounded-[16px] font-semibold text-[14px] md:text-[15px] transition-all duration-200 cursor-pointer select-none border box-border ${activeTab === 'approval'
            ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none hover:border-[#2638C5] hover:shadow-[0_2px_5px_rgba(69,69,233,0.18)]'
            : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9] hover:shadow-[0_1px_3px_rgba(69,69,233,0.10)]'
            }`}
        >
          <ShieldCheck className={`w-4 h-4 stroke-[2] ${activeTab === 'approval' ? 'text-white' : ''}`} />
          <span>Expense Approval</span>
        </button>

        {/* TAB 3: Expense Reports */}
        <button
          type="button"
          onClick={() => setActiveTab('reports')}
          className={`flex-1 h-[38px] min-w-[100px] flex items-center justify-center gap-2 rounded-[16px] font-semibold text-[14px] md:text-[15px] transition-all duration-200 cursor-pointer select-none border box-border ${activeTab === 'reports'
            ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none hover:border-[#2638C5] hover:shadow-[0_2px_5px_rgba(69,69,233,0.18)]'
            : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9] hover:shadow-[0_1px_3px_rgba(69,69,233,0.10)]'
            }`}
        >
          <BarChart3 className={`w-4 h-4 stroke-[2] ${activeTab === 'reports' ? 'text-white' : ''}`} />
          <span>Expense Reports</span>
        </button>
      </div>

      {/* 4. TAB CONTENT AREA */}
      {activeTab === 'my' && (
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[28px] md:rounded-[30px] p-6 md:p-8 shadow-none space-y-6">
          {/* Section Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-black dark:text-white tracking-tight">
                Expense Transactions
              </h2>
              <p className="text-sm font-semibold text-gray-600 dark:text-gray-400 mt-1">
                View and manage all expense records
              </p>
            </div>
            {!isAdmin && (
              <button
                onClick={() => setIsAddDialogOpen(true)}
                type="button"
                className="w-full sm:w-auto px-3 h-[40px] bg-[#4545E9] hover:bg-[#3737D4] active:scale-[0.98] text-white font-bold text-[15px] rounded-[14px] border-2 border-black flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm select-none"
              >
                <Plus className="w-5 h-5 stroke-[2.5]" />
                <span>Add Expense</span>
              </button>
            )}
          </div>

          {/* SEARCH AND FILTER AREA */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4 pt-2">
            {/* Search Input */}
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search expenses..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-[46px] pl-10 pr-4 bg-white dark:bg-slate-800 border-2 border-black dark:border-slate-600 rounded-[12px] text-sm text-black dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
              />
            </div>

            {/* Category Dropdown */}
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full min-w-0 h-[46px] px-3 bg-white dark:bg-slate-800 border-2 border-black dark:border-slate-600 rounded-[12px] text-sm font-medium text-black dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
            >
              <option value="all">All Categories</option>
              {categoriesList.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>

            {/* Status Dropdown */}
            <select
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="w-full min-w-0 h-[46px] px-3 bg-white dark:bg-slate-800 border-2 border-black dark:border-slate-600 rounded-[12px] text-sm font-medium text-black dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
            >
              <option value="all">All Status</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>

            {/* Date Filter Dropdown */}
            <select
              value={dateFilterOption}
              onChange={(e) => {
                setDateFilterOption(e.target.value);
                if (e.target.value !== 'custom') {
                  setCustomFromDate('');
                  setCustomToDate('');
                  setAppliedCustomFromDate('');
                  setAppliedCustomToDate('');
                }
              }}
              className="w-full min-w-0 h-[46px] px-3 bg-white dark:bg-slate-800 border-2 border-black dark:border-slate-600 rounded-[12px] text-sm font-medium text-black dark:text-white focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
            >
              <option value="all">All Dates</option>
              <option value="1month">Last 1 Month</option>
              <option value="3months">Last 3 Months</option>
              <option value="6months">Last 6 Months</option>
              <option value="custom">Custom Date Range</option>
            </select>
          </div>

          {/* CUSTOM DATE RANGE INPUTS (Displayed when "Custom Date Range" is selected) */}
          {dateFilterOption === 'custom' && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3 p-4 bg-slate-50 dark:bg-slate-800/50 border-2 border-black dark:border-slate-700 rounded-[14px]">
              <div className="flex-1 space-y-1">
                <label className="text-xs font-bold text-gray-700 dark:text-gray-300">
                  From Date
                </label>
                <input
                  type="date"
                  value={customFromDate}
                  onChange={(e) => setCustomFromDate(e.target.value)}
                  className="w-full h-[42px] px-3 bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-600 rounded-[10px] text-sm text-black dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
                />
              </div>

              <div className="flex-1 space-y-1">
                <label className="text-xs font-bold text-gray-700 dark:text-gray-300">
                  To Date
                </label>
                <input
                  type="date"
                  value={customToDate}
                  onChange={(e) => setCustomToDate(e.target.value)}
                  className="w-full h-[42px] px-3 bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-600 rounded-[10px] text-sm text-black dark:text-white font-medium focus:outline-none focus:ring-2 focus:ring-[#4545E9]"
                />
              </div>

              <button
                type="button"
                onClick={handleApplyCustomDateRange}
                className="h-[42px] px-5 bg-[#4545E9] hover:bg-[#3737D4] active:scale-[0.98] text-white font-bold text-sm rounded-[10px] border-2 border-black flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-sm select-none"
              >
                Apply Filter
              </button>
            </div>
          )}

          {/* EXPENSE TABLE */}
          <div className="border-2 border-black dark:border-slate-700 rounded-[20px] overflow-hidden bg-white dark:bg-slate-900">
            <div className="overflow-x-auto">
              <Table className="w-full min-w-[820px] lg:min-w-0 table-fixed">
                <TableHeader className="bg-slate-100 dark:bg-slate-800 border-b-2 border-black dark:border-slate-700">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[120px] whitespace-nowrap">Date</TableHead>
                    {showEmployeeColumn && (
                      <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[150px] whitespace-nowrap">Employee</TableHead>
                    )}
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[195px] whitespace-nowrap">Category</TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center">Description</TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[120px] whitespace-nowrap">Amount</TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[120px] whitespace-nowrap">Status</TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[120px] whitespace-nowrap">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredExpenses.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={showEmployeeColumn ? 7 : 6} className="text-center py-10 text-gray-500 font-semibold">
                        No expense records found matching your filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedExpenses.map((expense) => (
                      <TableRow key={expense.id} className="border-b border-gray-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <TableCell className="align-middle font-semibold text-sm text-gray-900 dark:text-gray-100 py-4 px-3 whitespace-nowrap text-center">
                          {expense.date}
                        </TableCell>
                        {showEmployeeColumn && (
                          <TableCell className="align-middle font-bold text-sm text-black dark:text-white py-4 px-3 text-center">
                            <span className="block w-full min-w-0 break-words [overflow-wrap:anywhere] text-center" title={expense.employee}>
                              {expense.employee}
                            </span>
                          </TableCell>
                        )}
                        <TableCell className="align-middle py-4 px-3 text-center">
                          <div className="flex justify-center">
                            <span className="inline-flex items-center justify-center max-w-full whitespace-normal break-words text-center leading-snug px-2.5 py-1 rounded-md text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700" title={getCategoryLabel(expense.category)}>
                              {getCategoryLabel(expense.category)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="align-middle font-medium text-sm text-gray-700 dark:text-gray-300 py-4 px-3 text-center">
                          <p
                            className="line-clamp-2 break-words [overflow-wrap:anywhere] leading-relaxed text-center mx-auto"
                            title={expense.description}
                          >
                            {expense.description}
                          </p>
                        </TableCell>
                        <TableCell className="align-middle font-bold text-sm text-black dark:text-white py-4 px-3 whitespace-nowrap text-center">
                          ₹{expense.amount.toLocaleString('en-IN')}
                        </TableCell>
                        <TableCell className="align-middle py-4 px-3 whitespace-nowrap text-center">
                          {expense.status === 'Approved' && (
                            <span className="inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800">
                              Approved
                            </span>
                          )}
                          {expense.status === 'Pending' && (
                            <span className="inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800">
                              Pending
                            </span>
                          )}
                          {expense.status === 'Rejected' && (
                            <span className="inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-800 border border-rose-300 dark:bg-rose-950/60 dark:text-rose-400 dark:border-rose-800">
                              Rejected
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="align-middle py-4 px-3 whitespace-nowrap text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                            <button
                              onClick={() => handleOpenViewExpense(expense)}
                              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-gray-700 dark:text-gray-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              title="View Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {canViewExpenseDocuments(expense, user) &&
                              (((expense as any).documents && (expense as any).documents.length > 0) ||
                                ((expense as any).receiptName &&
                                  !isDummyExpenseDocumentName(
                                    (expense as any).receiptName,
                                    (expense as any).invoiceNumber
                                  )) ||
                                Boolean(resolveBackendExpenseId(expense))) && (
                                <button
                                  type="button"
                                  disabled={downloadingDocId === expense.id}
                                  onClick={() => handleDownloadDocument(expense)}
                                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[#4545E9] dark:text-[#818cf8] hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors disabled:opacity-50"
                                  title="Download Document"
                                >
                                  {downloadingDocId === expense.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Download className="w-4 h-4" />
                                  )}
                                </button>
                              )}
                            {!isAdmin && expense.status && expense.status.toLowerCase() === 'pending' && (
                              <button
                                onClick={() => setDeleteExpenseId(expense.id)}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                                title="Delete Pending Expense"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Pagination for Admin Expense List */}
          <ExpensePagination
            currentPage={safeCurrentPage}
            totalItems={filteredExpenses.length}
            itemsPerPage={itemsPerPage}
            onPageChange={setCurrentPage}
            onItemsPerPageChange={handleItemsPerPageChange}
            entriesLabel="expenses"
            keyPrefix="admin-expenses"
          />
        </div>
      )}

      {/* TAB 2: EXPENSE APPROVAL */}
      {activeTab === 'approval' && (
        <div className="bg-white dark:bg-slate-900 border-[1.5px] border-black dark:border-slate-700 rounded-[20px] p-6 md:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            {approvalSubTab === 'pending' ? (
              <h2 className="text-xl font-bold text-black dark:text-white">Expense Approval Requests</h2>
            ) : (
              <h2 className="text-xl font-bold text-black dark:text-white">Recent Decisions</h2>
            )}

            <div className="w-full sm:w-auto min-w-[280px] min-h-[44px] bg-white dark:bg-slate-900 border border-[#111111] dark:border-slate-700 rounded-[18px] p-[4px] box-border flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setApprovalSubTab('pending')}
                className={`flex-1 sm:flex-initial px-4 h-[36px] flex items-center justify-center gap-2 rounded-[14px] font-semibold text-[13px] md:text-[14px] transition-all duration-200 cursor-pointer select-none border box-border ${approvalSubTab === 'pending'
                  ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
                  : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
                  }`}
              >
                <Clock className={`w-3.5 h-3.5 stroke-[2] ${approvalSubTab === 'pending' ? 'text-white' : ''}`} />
                <span>Pending Requests</span>
                {pendingApprovalRequests.length > 0 && (
                  <span className={`px-2 py-0.5 text-[11px] font-extrabold rounded-full ${approvalSubTab === 'pending' ? 'bg-amber-400 text-black' : 'bg-slate-100 dark:bg-slate-800 text-black dark:text-white'}`}>
                    {pendingApprovalRequests.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setApprovalSubTab('decisions')}
                className={`flex-1 sm:flex-initial px-4 h-[36px] flex items-center justify-center gap-2 rounded-[14px] font-semibold text-[13px] md:text-[14px] transition-all duration-200 cursor-pointer select-none border box-border ${approvalSubTab === 'decisions'
                  ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
                  : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
                  }`}
              >
                <CheckCircle2 className={`w-3.5 h-3.5 stroke-[2] ${approvalSubTab === 'decisions' ? 'text-white' : ''}`} />
                <span>Recent Decisions</span>
              </button>
            </div>
          </div>

          {approvalSubTab === 'pending' && (
            <>
              {/* Pending Expense Approval Requests List */}
              <div className="space-y-4">
                {pendingApprovalRequests.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground border-2 border-dashed border-gray-200 dark:border-slate-800 rounded-xl">
                    <CheckCircle2 className="h-10 w-10 mx-auto mb-2 opacity-40 text-emerald-500" />
                    <p className="font-semibold text-sm">No pending expense requests to review</p>
                  </div>
                ) : (
                  paginatedPendingRequests.map((request) => (
                    <div
                      key={request.id}
                      id={`expense-request-${request.id}`}
                      className="border-2 border-[#000000] dark:border-slate-700 rounded-xl p-4 sm:p-5 transition-all duration-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:shadow-md bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 lg:gap-6">
                        <div className="space-y-2.5 flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <User className="h-4 w-4 flex-shrink-0 text-black dark:text-white" />
                            <span className="text-[14px] font-black text-black dark:text-white">
                              {request.employee}
                            </span>
                            <Badge
                              variant="outline"
                              className="text-[11px] uppercase font-bold text-black dark:text-white border-black/20"
                            >
                              {(request as any).role || 'EMPLOYEE'}
                            </Badge>
                            <span className="text-[12px] font-bold text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800">
                              {getCategoryLabel(request.category)}
                            </span>
                            <span className="text-[12px] text-black dark:text-white font-bold">
                              ID: {(request as any).employeeId || (request as any).employee_id || request.id}
                            </span>
                          </div>
                          <div className="flex items-center gap-x-4 gap-y-1.5 text-[12px] text-black dark:text-white font-bold flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <FileText className="h-3.5 w-3.5 flex-shrink-0 text-slate-600 dark:text-slate-400" />
                              <span>{(request as any).department || 'Engineering, Finance, Sales'}</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Calendar className="h-3.5 w-3.5 flex-shrink-0 text-slate-600 dark:text-slate-400" />
                              <span>{request.date}</span>
                            </div>
                            <div className="flex items-center gap-1">
                              <span className="font-bold text-[#4545E9] dark:text-[#818cf8]">₹{request.amount.toLocaleString('en-IN')}</span>
                            </div>
                            {(() => {
                              const backendDocs =
                                documentsByExpenseId[request.id] ??
                                (Array.isArray((request as any).documents) ? (request as any).documents : []);
                              const validBackendDoc = backendDocs.find(
                                (d: ExpenseDocumentResponse) =>
                                  d &&
                                  (Boolean(d.document_id) ||
                                    (d.document_name &&
                                      !isDummyExpenseDocumentName(
                                        d.document_name,
                                        (request as any).invoiceNumber
                                      )))
                              );
                              const isBackendRecord = request.id > 0 && request.id < 1_000_000_000_000;
                              const docStatus = docLoadStatusByExpenseId[request.id];
                              const validLocalName =
                                !isBackendRecord &&
                                  request.receiptName &&
                                  !isDummyExpenseDocumentName(
                                    request.receiptName,
                                    (request as any).invoiceNumber
                                  )
                                  ? request.receiptName
                                  : undefined;
                              const displayDocName = validBackendDoc?.document_name || validLocalName;

                              if (isBackendRecord && docStatus === 'loading' && !displayDocName) {
                                return (
                                  <div className="flex items-center gap-1 text-gray-500 font-medium text-xs">
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                    <span>Checking document...</span>
                                  </div>
                                );
                              }

                              if (isBackendRecord && docStatus === 'error' && !displayDocName) {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isAdmin) {
                                        handleOpenDocument(request);
                                      }
                                    }}
                                    className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold text-xs hover:underline cursor-pointer"
                                  >
                                    <Receipt className="h-3 w-3 flex-shrink-0" />
                                    <span>Document Status Unavailable (Click to retry)</span>
                                  </button>
                                );
                              }

                              if (displayDocName) {
                                return (
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isAdmin) {
                                          handleOpenDocument({
                                            ...request,
                                            documents: validBackendDoc ? backendDocs : (request as any).documents,
                                            receiptName: displayDocName,
                                          });
                                        }
                                      }}
                                      className={`flex items-center gap-1 text-[#4545E9] dark:text-[#818cf8] ${isAdmin ? 'cursor-pointer hover:underline hover:opacity-80' : ''
                                        }`}
                                      title={isAdmin ? 'View Document' : displayDocName}
                                    >
                                      {openingDocId === request.id ? (
                                        <Loader2 className="h-3 w-3 flex-shrink-0 animate-spin" />
                                      ) : (
                                        <Receipt className="h-3 w-3 flex-shrink-0" />
                                      )}
                                      <span className="truncate max-w-[160px]">{displayDocName}</span>
                                      {isAdmin && <ExternalLink className="h-2.5 w-2.5 flex-shrink-0 opacity-70" />}
                                    </button>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        disabled={downloadingDocId === request.id}
                                        onClick={() =>
                                          handleDownloadDocument({
                                            ...request,
                                            documents: validBackendDoc ? backendDocs : (request as any).documents,
                                            receiptName: displayDocName,
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[#4545E9] dark:text-[#818cf8] hover:bg-blue-50 dark:hover:bg-blue-950/40 text-xs font-bold disabled:opacity-50"
                                        title="Download Document"
                                      >
                                        {downloadingDocId === request.id ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Download className="h-3 w-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <div className="flex items-center gap-1 text-gray-400 dark:text-gray-500 font-medium text-xs">
                                  <span className="text-rose-500 font-semibold">No Document Uploaded</span>
                                </div>
                              );
                            })()}
                          </div>
                          <div className="text-sm min-w-0">
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="text-[13px] font-bold text-black dark:text-white whitespace-nowrap shrink-0 leading-5">Reason:</span>
                              <div className="text-slate-800 dark:text-slate-200 text-[13px] font-semibold line-clamp-2 min-w-0 break-words [overflow-wrap:anywhere] leading-5">
                                {request.description}
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap flex-shrink-0">
                          <Button
                            size="sm"
                            disabled={processingId === request.id}
                            onClick={() => handleApproveStatus(request.id)}
                            className="w-28 px-4 h-9 gap-2 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 text-white font-bold shadow-md hover:shadow-lg transition-all duration-200 flex items-center justify-center text-[12px] disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                            <span className="whitespace-nowrap">
                              {processingId === request.id ? 'Approving...' : 'Approve'}
                            </span>
                          </Button>
                          <Button
                            size="sm"
                            disabled={processingId === request.id}
                            onClick={() => handleRejectStatus(request.id)}
                            className="w-28 px-4 h-9 gap-2 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white font-bold shadow-md hover:shadow-lg transition-all duration-200 flex items-center justify-center text-[12px] disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="h-4 w-4 flex-shrink-0" />
                            <span className="whitespace-nowrap">
                              {processingId === request.id ? 'Rejecting...' : 'Reject'}
                            </span>
                          </Button>
                          {!isAdmin && (
                            <button
                              onClick={() => setDeleteExpenseId(request.id)}
                              className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors h-9 w-9 flex items-center justify-center cursor-pointer"
                              title="Delete Pending Expense"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Pagination for Pending Approval Requests (matches Recent Decisions UI) */}
              <ExpenseApprovalHistoryPagination
                currentPage={safePendingPage}
                totalItems={pendingApprovalRequests.length}
                itemsPerPage={pendingItemsPerPage}
                onPageChange={setPendingCurrentPage}
                onItemsPerPageChange={handlePendingItemsPerPageChange}
                keyPrefix="admin-pending-requests"
              />
            </>
          )}

          {approvalSubTab === 'decisions' && (
            <div>
              <div className="flex flex-wrap items-end gap-4 mb-6">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">DURATION</label>
                  <div className="relative">
                    <select
                      value={historyDurationFilter}
                      onChange={(e) => setHistoryDurationFilter(e.target.value)}
                      className="h-[42px] px-4 pr-10 bg-white dark:bg-slate-800 border-[1.5px] border-black dark:border-slate-600 rounded-[10px] text-[15px] font-bold text-black dark:text-white focus:outline-none appearance-none cursor-pointer min-w-[150px]"
                    >
                      <option value="All History">All History</option>
                      <option value="Today">Today</option>
                      <option value="This Week">This Week</option>
                      <option value="This Month">This Month</option>
                      <option value="Last 3 Months">Last 3 Months</option>
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">STATUS</label>
                  <div className="relative">
                    <select
                      value={historyStatusFilter}
                      onChange={(e) => setHistoryStatusFilter(e.target.value)}
                      className="h-[42px] px-4 pr-10 bg-white dark:bg-slate-800 border-[1.5px] border-black dark:border-slate-600 rounded-[10px] text-[15px] font-bold text-black dark:text-white focus:outline-none appearance-none cursor-pointer min-w-[140px]"
                    >
                      <option value="All Status">All Status</option>
                      <option value="Approved">Approved</option>
                      <option value="Rejected">Rejected</option>
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                {filteredHistoryExpenses.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground border-2 border-dashed border-gray-200 dark:border-slate-800 rounded-xl">
                    <p className="font-semibold text-sm">No transactions found for the selected filter.</p>
                  </div>
                ) : (
                  paginatedHistoryExpenses.map((expense) => (
                    <div key={expense.id} className="border-[1.5px] border-black dark:border-slate-700 rounded-[14px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 transition-all shadow-sm min-w-0">
                      <div className="flex flex-col space-y-1.5 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-[17px] text-black dark:text-white tracking-tight">{expense.employee}</span>
                          <span className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider">
                            {(expense as any).role || 'EMPLOYEE'}
                          </span>
                          <span className="font-bold text-[15px] text-black dark:text-white">{getCategoryLabel(expense.category)}</span>
                        </div>
                        <div className="text-[14px] font-bold text-black dark:text-white tracking-tight line-clamp-2 break-words [overflow-wrap:anywhere]">
                          <span>{expense.date}</span>
                          <span className="mx-1.5 text-slate-400">•</span>
                          <span>{expense.description}</span>
                        </div>
                        <div className="text-[15px] font-bold text-[#4545E9] dark:text-[#818cf8] tracking-tight">
                          Amount: ₹{expense.amount.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div className="shrink-0 flex flex-wrap items-center gap-2 sm:justify-end">
                        <button
                          type="button"
                          onClick={() => handleOpenViewExpense(expense)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          title="View Details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Details</span>
                        </button>
                        {isAdmin && Boolean(resolveBackendExpenseId(expense)) && (
                          <>
                            <button
                              type="button"
                              disabled={openingDocId === expense.id}
                              onClick={() => handleOpenDocument(expense)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-[#4545E9] dark:text-[#818cf8] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors disabled:opacity-50"
                              title="View Receipt Document"
                            >
                              {openingDocId === expense.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileText className="w-3.5 h-3.5" />
                              )}
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              disabled={downloadingDocId === expense.id}
                              onClick={() => handleDownloadDocument(expense)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-[#4545E9] dark:text-[#818cf8] hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors disabled:opacity-50"
                              title="Download Receipt Document"
                            >
                              {downloadingDocId === expense.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>Download</span>
                            </button>
                          </>
                        )}
                        {expense.status === 'Approved' && (
                          <div className="inline-flex items-center justify-center min-w-[116px] gap-1.5 bg-[#10b981] text-white px-4 py-1.5 rounded-full font-bold text-[14px] shadow-[0_4px_14px_rgba(16,185,129,0.39)]">
                            <CheckCircle2 className="w-4 h-4 stroke-[2.5] shrink-0" />
                            <span>Approved</span>
                          </div>
                        )}
                        {expense.status === 'Rejected' && (
                          <div className="inline-flex items-center justify-center min-w-[116px] gap-1.5 bg-[#ef4444] text-white px-4 py-1.5 rounded-full font-bold text-[14px] shadow-[0_4px_14px_rgba(239,68,68,0.39)]">
                            <XCircle className="w-4 h-4 stroke-[2.5] shrink-0" />
                            <span>Rejected</span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <ExpenseApprovalHistoryPagination
                currentPage={safeRecentDecisionsPage}
                totalItems={filteredHistoryExpenses.length}
                itemsPerPage={recentDecisionsItemsPerPage}
                onPageChange={setRecentDecisionsCurrentPage}
                onItemsPerPageChange={handleRecentDecisionsItemsPerPageChange}
                keyPrefix="admin-approval-history"
              />
            </div>
          )}
        </div>
      )}

      {/* TAB 3: EXPENSE REPORTS */}
      {activeTab === 'reports' && (
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[28px] md:rounded-[30px] p-6 md:p-8 shadow-none space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-black dark:text-white tracking-tight">
                Expense Reports & Analytics
              </h2>
              <p className="text-sm font-semibold text-gray-600 dark:text-gray-400 mt-1">
                Category spending breakdown and export reports
              </p>
            </div>
            <button
              onClick={() => {
                toast({
                  title: 'Report Downloaded',
                  description: 'Detailed category spending report has been downloaded.',
                });
              }}
              className="px-4 py-2.5 bg-[#4545E9] text-white font-bold rounded-[12px] border-2 border-black flex items-center gap-2 text-sm"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Download Report</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
            {categoriesList.map((catObj) => {
              // If admin dashboard stats are available from backend, use exact aggregated metrics
              const dashboardMatch = adminDashboardStats?.find(
                (d) =>
                  d.category_name.trim().toLowerCase() === catObj.label.trim().toLowerCase() ||
                  d.category_name.trim().toLowerCase() === catObj.value.trim().toLowerCase()
              );

              const catTotal = dashboardMatch
                ? Number(dashboardMatch.total_amount) || 0
                : expenses
                  .filter((e) => {
                    const catVal = e.category ? e.category.toLowerCase() : '';
                    const catLabel = getCategoryLabel(e.category).toLowerCase();
                    return catVal === catObj.value.toLowerCase() || catLabel === catObj.label.toLowerCase();
                  })
                  .reduce((a, c) => a + (c.amount || 0), 0);

              const catCount = dashboardMatch
                ? Number(dashboardMatch.expense_count) || 0
                : expenses.filter((e) => {
                  const catVal = e.category ? e.category.toLowerCase() : '';
                  const catLabel = getCategoryLabel(e.category).toLowerCase();
                  return catVal === catObj.value.toLowerCase() || catLabel === catObj.label.toLowerCase();
                }).length;

              return (
                <div key={catObj.value} className="p-5 border-2 border-black dark:border-slate-700 rounded-[20px] bg-slate-50 dark:bg-slate-800/50 flex justify-between items-center">
                  <div>
                    <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">{catObj.label}</span>
                    <h4 className="text-2xl font-bold text-black dark:text-white mt-1">
                      ₹{catTotal.toLocaleString('en-IN')}
                    </h4>
                  </div>
                  <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/50 text-[#4545E9] flex items-center justify-center font-bold">
                    {catCount}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VIEW EXPENSE DIALOG */}
      {viewExpense && (
        <Dialog open={!!viewExpense} onOpenChange={() => setViewExpense(null)}>
          <DialogContent className="w-[95vw] sm:max-w-[480px] max-h-[85vh] flex flex-col border-2 border-black rounded-[24px] p-0 overflow-hidden">
            <DialogHeader className="flex-shrink-0 !pr-14">
              <DialogTitle className="text-xl font-bold text-black">Expense Details</DialogTitle>
            </DialogHeader>
            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden !px-6 !py-4 space-y-3 text-sm">
              <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Employee</span>
                <span className="font-bold text-black dark:text-white text-right min-w-0 break-words [overflow-wrap:anywhere]">{viewExpense.employee}</span>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Date</span>
                <span className="font-bold text-black dark:text-white text-right min-w-0">{viewExpense.date}</span>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Category</span>
                <span className="font-bold text-black dark:text-white text-right min-w-0 break-words [overflow-wrap:anywhere]">{getCategoryLabel(viewExpense.category)}</span>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Amount</span>
                <span className="font-bold text-black dark:text-white text-base text-right min-w-0">₹{viewExpense.amount.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex items-center justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Status</span>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold shrink-0 ${viewExpense.status === 'Approved'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : viewExpense.status === 'Rejected'
                        ? 'bg-rose-100 text-rose-800 border border-rose-300'
                        : 'bg-amber-100 text-amber-800 border border-amber-300'
                    }`}
                >
                  {viewExpense.status}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4 border-b border-border/60 pb-2.5 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 shrink-0">Document / Receipt</span>
                {Array.isArray((viewExpense as any).documents) && (viewExpense as any).documents.length > 0 ? (
                  <div className="flex flex-col items-end gap-2.5 min-w-0 flex-1">
                    {(viewExpense as any).documents.map((doc: any, idx: number) => {
                      const docIdNum = Number(doc?.document_id ?? doc?.id) || undefined;
                      const docLabel = doc?.document_name || (viewExpense as any).receiptName || `Document ${idx + 1}`;
                      const keySuffix = docIdNum ? `${viewExpense.id}-${docIdNum}` : viewExpense.id;
                      const isViewing = openingDocId === keySuffix || openingDocId === viewExpense.id;
                      const isDownloading = downloadingDocId === keySuffix || downloadingDocId === viewExpense.id;
                      return (
                        <div key={docIdNum ?? `${docLabel}-${idx}`} className="flex flex-col items-end gap-1.5 min-w-0 w-full">
                          <div
                            className="flex items-center justify-end gap-1.5 min-w-0 text-[#4545E9] dark:text-[#818cf8] font-bold"
                            title={docLabel}
                          >
                            <Receipt className="h-4 w-4 flex-shrink-0" />
                            <span className="truncate max-w-[200px]">{docLabel}</span>
                          </div>
                          {(isAdmin || canViewExpenseDocuments(viewExpense, user)) && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isViewing}
                                onClick={() => handleOpenDocument(viewExpense, docIdNum)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-black dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                              >
                                {isViewing ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                disabled={isDownloading}
                                onClick={() => handleDownloadDocument(viewExpense, docIdNum)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-black bg-[#4545E9] hover:bg-[#3737D4] text-xs font-bold text-white disabled:opacity-50"
                              >
                                {isDownloading ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Download className="h-3.5 w-3.5" />
                                )}
                                <span>Download</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (viewExpense as any).receiptName &&
                  !isDummyExpenseDocumentName(
                    (viewExpense as any).receiptName,
                    (viewExpense as any).invoiceNumber
                  ) ? (
                  <div className="flex flex-col items-end gap-1.5 min-w-0">
                    <div
                      className="flex items-center justify-end gap-1.5 min-w-0 text-[#4545E9] dark:text-[#818cf8] font-bold"
                      title={(viewExpense as any).receiptName}
                    >
                      <Receipt className="h-4 w-4 flex-shrink-0" />
                      <span className="truncate max-w-[200px]">{(viewExpense as any).receiptName}</span>
                    </div>
                    {(isAdmin || canViewExpenseDocuments(viewExpense, user)) && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={openingDocId === viewExpense.id}
                          onClick={() => handleOpenDocument(viewExpense)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-black dark:border-slate-600 bg-white dark:bg-slate-800 text-xs font-bold text-black dark:text-white hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                        >
                          {openingDocId === viewExpense.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Eye className="h-3.5 w-3.5" />
                          )}
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          disabled={downloadingDocId === viewExpense.id}
                          onClick={() => handleDownloadDocument(viewExpense)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-black bg-[#4545E9] hover:bg-[#3737D4] text-xs font-bold text-white disabled:opacity-50"
                        >
                          {downloadingDocId === viewExpense.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          <span>Download</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-right min-w-0">
                    <span className="text-xs font-semibold text-rose-500 block">No Document Uploaded</span>
                    <span className="text-[11px] text-gray-400 dark:text-gray-500 block break-words">The employee has not uploaded any receipt or invoice.</span>
                  </div>
                )}
              </div>
              <div className="space-y-1.5 pt-1 min-w-0">
                <span className="font-semibold text-gray-500 dark:text-gray-400 block">Description</span>
                <p className="font-medium text-black dark:text-white bg-gray-50 dark:bg-slate-800/70 p-3 rounded-xl border border-gray-200 dark:border-slate-700 whitespace-pre-wrap break-words [overflow-wrap:anywhere] max-h-48 overflow-y-auto leading-relaxed">
                  {viewExpense.description}
                </p>
              </div>
            </div>
            <DialogFooter className="flex-shrink-0">
              <Button onClick={() => setViewExpense(null)} className="bg-black text-white font-bold rounded-[12px]">
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* ADMIN DOCUMENT PREVIEW DIALOG (PDF & Image) */}
      {previewDocument && (
        <Dialog open={!!previewDocument} onOpenChange={(open) => !open && closePreviewDocument()}>
          <DialogContent className="max-w-[95vw] md:max-w-4xl max-h-[90vh] flex flex-col border-2 border-black rounded-[24px] p-0 overflow-hidden bg-white dark:bg-slate-900">
            <DialogHeader className="px-6 py-4 border-b-2 border-black dark:border-slate-800 flex flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="h-5 w-5 text-[#4545E9] shrink-0" />
                <DialogTitle className="text-base md:text-lg font-bold text-black dark:text-white truncate">
                  {previewDocument.name}
                </DialogTitle>
              </div>
              <div className="flex items-center gap-2 shrink-0 pr-6">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => window.open(previewDocument.url, '_blank')}
                  className="border-2 border-black rounded-[10px] font-bold text-xs gap-1.5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open in Tab
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={downloadingDocId === (previewDocument.expenseId || previewDocument.name)}
                  onClick={() => {
                    if (previewDocument.expenseId) {
                      handleDownloadDocument({
                        id: previewDocument.expenseId,
                        expense_id: previewDocument.expenseId,
                        receiptName: previewDocument.name,
                        documents: previewDocument.documentId
                          ? [
                              {
                                document_id: previewDocument.documentId,
                                document_name: previewDocument.name,
                                document_type: previewDocument.mimeType,
                              },
                            ]
                          : undefined,
                      });
                    } else {
                      const link = document.createElement('a');
                      link.href = previewDocument.url;
                      link.download = previewDocument.name;
                      document.body.appendChild(link);
                      link.click();
                      document.body.removeChild(link);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#4545E9] hover:bg-[#3737D4] text-white font-bold text-xs rounded-[10px] border-2 border-black"
                >
                  {downloadingDocId === (previewDocument.expenseId || previewDocument.name) ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Download
                </Button>
              </div>
            </DialogHeader>

            <div className="flex-1 min-h-[60vh] max-h-[75vh] overflow-auto bg-slate-100 dark:bg-slate-950 flex items-center justify-center p-4">
              {previewDocument.isPdf ? (
                <iframe
                  src={previewDocument.url}
                  title={previewDocument.name}
                  className="w-full h-[68vh] rounded-lg border border-slate-300 dark:border-slate-700 bg-white"
                />
              ) : previewDocument.isImage ? (
                <img
                  src={previewDocument.url}
                  alt={previewDocument.name}
                  className="max-w-full max-h-[68vh] object-contain rounded-lg border border-slate-300 dark:border-slate-700 shadow-sm"
                />
              ) : (
                <div className="text-center space-y-2 p-6">
                  <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    Preview is unavailable for this file format ({previewDocument.mimeType}).
                  </p>
                  <a
                    href={previewDocument.url}
                    download={previewDocument.name}
                    className="inline-flex items-center gap-2 px-4 py-2 bg-[#4545E9] text-white font-bold text-sm rounded-[12px] border-2 border-black"
                  >
                    <Download className="h-4 w-4" />
                    Download File
                  </a>
                </div>
              )}
            </div>

            <DialogFooter className="px-6 py-3 border-t border-gray-200 dark:border-slate-800">
              <Button
                type="button"
                onClick={closePreviewDocument}
                className="bg-black text-white font-bold rounded-[12px]"
              >
                Close Preview
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* REUSED PROFESSIONAL ADD & EDIT EXPENSE MODAL */}
      <AddExpenseModal
        isOpen={(!isAdmin && isAddDialogOpen) || !!editExpense}
        editExpense={editExpense}
        onClose={() => {
          setIsAddDialogOpen(false);
          setEditExpense(null);
        }}
        onExpenseCreated={(newExp) => {
          setExpenses([newExp, ...expenses]);
        }}
        onExpenseUpdated={(updatedExp) => {
          setExpenses((prev) =>
            prev.map((item) => (item.id === updatedExp.id ? { ...item, ...updatedExp } : item))
          );
        }}
      />

      {/* DELETE CONFIRMATION ALERT DIALOG */}
      <AlertDialog open={deleteExpenseId !== null} onOpenChange={() => setDeleteExpenseId(null)}>
        <AlertDialogContent className="border-2 border-black rounded-[24px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-bold text-lg text-black">Delete Expense Record</AlertDialogTitle>
            <AlertDialogDescription className="text-gray-600 font-medium">
              Are you sure you want to delete this expense record? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-2 border-black rounded-[12px] font-semibold">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDelete} className="bg-rose-600 hover:bg-rose-700 text-white font-bold border-2 border-black rounded-[12px]">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
