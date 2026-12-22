import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { normalizeRole } from '@/utils/navigation';
import ExpensesHeader from '@/components/expenses/ExpensesHeader';
import {
  expensesService,
  ExpenseOut,
  ExpenseDocumentResponse,
  isDummyExpenseDocumentName,
  sanitizeStoredExpenseRecords,
  isExpenseOwnedByUser,
  mergeApiExpensesWithStorage,
  sortAndDedupeExpenses,
  getDeletedExpenseIds,
  recordDeletedExpenseId,
  canApproveOrRejectExpense,
  canPerformAdminExpenseAction,
  resolveBackendExpenseId,
  verifyExpenseHasSupportingDocument,
  resolveExpenseDocumentForPreview,
  downloadExpenseDocumentFile,
  canViewExpenseDocuments,
  EmployeeDirectoryEntry,
  isPlaceholderEmployeeName,
  buildEmployeeDirectoryMap,
  hasEmployeeDirectoryMatch,
  resolveExpenseEmployeeDetails,
} from '@/services/expensesService';
import { apiService } from '@/lib/api';
import { AddExpenseModal } from '@/components/expenses/AddExpenseModal';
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
  User,
  ReceiptText,
  Receipt,
  ShieldCheck,
  XCircle,
  FileText,
  Loader2,
  ExternalLink,
  Download,
  ChevronDown,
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
  EXPENSE_CATEGORIES,
  getCategoryLabel,
  ExpenseCategory,
  ExpenseItem,
  getExpenseDateYMD,
  getTodayYMD,
  getPastMonthsYMD,
} from '@/constants/expenseConstants';
import {
  ExpensePagination,
  ExpenseApprovalHistoryPagination,
} from '@/components/expenses/ExpensePagination';

const EXPENSES_STORAGE_KEY = 'staffly_expenses_data';

const getStoredExpenses = (): ExpenseItem[] => {
  try {
    const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const { sanitized, changed } = sanitizeStoredExpenseRecords<ExpenseItem>(parsed);
        if (changed) {
          try {
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(sanitized));
          } catch {
            // ignore write failure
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

export default function EmployeeExpensesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const userRole = (user?.role || '').toLowerCase();
  const isHrApprover = canApproveOrRejectExpense(userRole) && !canPerformAdminExpenseAction(userRole);
  const isEmployeeRoleHidden = ['hr', 'manager', 'tl', 'team_lead', 'teamlead', 'employee', 'staff'].includes(userRole);
  const showEmployeeColumn = !isEmployeeRoleHidden;
  const [activeTab, setActiveTab] = useState<'my' | 'approval'>('my');
  const [approvalSubTab, setApprovalSubTab] = useState<'pending' | 'decisions'>('pending');
  const [processingApprovalId, setProcessingApprovalId] = useState<number | null>(null);
  const [pendingCurrentPage, setPendingCurrentPage] = useState(1);
  const [pendingItemsPerPage, setPendingItemsPerPage] = useState(10);

  const handlePendingItemsPerPageChange = (nextItemsPerPage: number) => {
    setPendingItemsPerPage(nextItemsPerPage);
    setPendingCurrentPage(1);
  };
  const [decisionsDurationFilter, setDecisionsDurationFilter] = useState<string>('All History');
  const [decisionsStatusFilter, setDecisionsStatusFilter] = useState<string>('All Status');
  const [recentDecisionsCurrentPage, setRecentDecisionsCurrentPage] = useState(1);
  const [recentDecisionsItemsPerPage, setRecentDecisionsItemsPerPage] = useState(10);

  const handleRecentDecisionsItemsPerPageChange = (nextItemsPerPage: number) => {
    setRecentDecisionsItemsPerPage(nextItemsPerPage);
    setRecentDecisionsCurrentPage(1);
  };
  const [approvalDocsByExpenseId, setApprovalDocsByExpenseId] = useState<Record<number, ExpenseDocumentResponse[]>>({});
  const [approvalDocStatusByExpenseId, setApprovalDocStatusByExpenseId] = useState<Record<number, 'loading' | 'loaded' | 'error'>>({});
  const fetchedApprovalDocIdsRef = useRef<Set<number>>(new Set());
  const [openingDocId, setOpeningDocId] = useState<number | string | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<number | string | null>(null);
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

  // Opens an expense document via GET .../file?mode=view only when authorized (Owner or HR/Admin approver)
  const handleOpenDocument = async (expenseItem: ExpenseItem | any, targetDocumentId?: number) => {
    if (!canViewExpenseDocuments(expenseItem, effectiveUser)) {
      toast({
        title: 'Access Restricted',
        description: 'You are only authorized to view documents for your own expenses.',
        variant: 'destructive',
      });
      return;
    }

    const expenseId = Number(expenseItem?.id || expenseItem?.expense_id);
    const cachedDocs = expenseId ? approvalDocsByExpenseId[expenseId] : undefined;
    const loadingKey =
      expenseId && targetDocumentId
        ? `${expenseId}-${targetDocumentId}`
        : expenseId || expenseItem?.receiptName || 'doc';
    setOpeningDocId(loadingKey);

    try {
      const result = await resolveExpenseDocumentForPreview(
        expenseItem,
        effectiveUser,
        cachedDocs,
        targetDocumentId
      );
      if (expenseId && Array.isArray(result.docs)) {
        setApprovalDocsByExpenseId((prev) => ({ ...prev, [expenseId]: result.docs! }));
        setApprovalDocStatusByExpenseId((prev) => ({ ...prev, [expenseId]: 'loaded' }));
        fetchedApprovalDocIdsRef.current.add(expenseId);
      }

      if (result.status === 'not_found' || !result.preview) {
        toast({
          title: 'No Document Uploaded',
          description: 'No receipt or invoice has been uploaded for this expense.',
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
      console.error('EmployeeExpensesPage document view error:', err);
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

  // Downloads an expense document via GET .../file?mode=download with original filename
  const handleDownloadDocument = async (expenseItem: ExpenseItem | any, targetDocumentId?: number) => {
    if (!canViewExpenseDocuments(expenseItem, effectiveUser)) {
      toast({
        title: 'Access Restricted',
        description: 'You are only authorized to download documents for your own expenses.',
        variant: 'destructive',
      });
      return;
    }

    const expenseId = Number(expenseItem?.id || expenseItem?.expense_id);
    const cachedDocs = expenseId ? approvalDocsByExpenseId[expenseId] : undefined;
    const loadingKey =
      expenseId && targetDocumentId
        ? `${expenseId}-${targetDocumentId}`
        : expenseId || expenseItem?.receiptName || 'doc';
    setDownloadingDocId(loadingKey);

    try {
      const result = await downloadExpenseDocumentFile(
        expenseItem,
        effectiveUser,
        cachedDocs,
        targetDocumentId
      );
      if (expenseId && Array.isArray(result.docs)) {
        setApprovalDocsByExpenseId((prev) => ({ ...prev, [expenseId]: result.docs! }));
        setApprovalDocStatusByExpenseId((prev) => ({ ...prev, [expenseId]: 'loaded' }));
        fetchedApprovalDocIdsRef.current.add(expenseId);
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
      console.error('EmployeeExpensesPage document download error:', err);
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

  // Full expenses list stored in shared storage key
  const [allExpenses, setAllExpenses] = useState<ExpenseItem[]>(() => sortAndDedupeExpenses(getStoredExpenses()));
  const [employeesMap, setEmployeesMap] = useState<Record<string, EmployeeDirectoryEntry>>({});
  const employeesMapRef = useRef<Record<string, EmployeeDirectoryEntry>>({});
  const fetchedEmployeeLookupIdsRef = useRef<Set<string>>(new Set());
  const expensesSerializedRef = useRef<string>('');
  const suppressStorageBroadcastRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (previewDocumentRef.current?.revokeOnClose && previewDocumentRef.current.url) {
        URL.revokeObjectURL(previewDocumentRef.current.url);
      }
    };
  }, []);

  useEffect(() => {
    employeesMapRef.current = employeesMap;
  }, [employeesMap]);

  // Sync to shared localStorage whenever expenses update (deduped & guarded against event loops)
  useEffect(() => {
    try {
      const serialized = JSON.stringify(allExpenses);
      if (serialized === expensesSerializedRef.current) {
        suppressStorageBroadcastRef.current = false;
        return;
      }
      expensesSerializedRef.current = serialized;
      localStorage.setItem(EXPENSES_STORAGE_KEY, serialized);
      if (suppressStorageBroadcastRef.current) {
        suppressStorageBroadcastRef.current = false;
        return;
      }
      window.dispatchEvent(
        new CustomEvent('staffly_expenses_updated', { detail: { source: 'EmployeeExpensesPage' } })
      );
    } catch (err) {
      suppressStorageBroadcastRef.current = false;
      console.error('Failed to save expenses to localStorage:', err);
    }
  }, [allExpenses]);

  // Listen for cross-tab/modal storage updates so newly submitted employee expenses appear in HR view
  useEffect(() => {
    const syncFromSharedStorage = () => {
      try {
        const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
        if (!raw || raw === expensesSerializedRef.current) return;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return;
        const deletedIds = getDeletedExpenseIds();
        const { sanitized } = sanitizeStoredExpenseRecords<ExpenseItem>(parsed);
        const filtered = sanitized.filter((item) => {
          if (!item) return false;
          const numericId = Number(item.id ?? (item as any).expense_id);
          return Number.isNaN(numericId) || !deletedIds.has(numericId);
        });
        const sorted = sortAndDedupeExpenses(filtered);
        const nextSerialized = JSON.stringify(sorted);
        if (nextSerialized === expensesSerializedRef.current) return;
        suppressStorageBroadcastRef.current = true;
        setAllExpenses(sorted);
      } catch (err) {
        console.debug('Storage sync info:', err);
      }
    };

    const handleCustomExpenseUpdate = (evt: Event) => {
      const customEvt = evt as CustomEvent<{ source?: string }>;
      if (customEvt?.detail?.source === 'EmployeeExpensesPage') return;
      syncFromSharedStorage();
    };

    const handleStorageEvent = (evt: StorageEvent) => {
      if (evt.key === EXPENSES_STORAGE_KEY || evt.key === null) {
        syncFromSharedStorage();
      }
    };

    window.addEventListener('staffly_expenses_updated', handleCustomExpenseUpdate);
    window.addEventListener('storage', handleStorageEvent);
    return () => {
      window.removeEventListener('staffly_expenses_updated', handleCustomExpenseUpdate);
      window.removeEventListener('storage', handleStorageEvent);
    };
  }, []);

  // Enriched employee code for the logged-in user (helps match cached Admin/HR records carrying EMP-codes)
  const [resolvedUserEmployeeCode, setResolvedUserEmployeeCode] = useState<string>('');
  const [apiDiagnostics, setApiDiagnostics] = useState<{
    apiStatus?: number;
    restricted?: boolean;
    apiCount: number;
    mergedCount: number;
  }>({ apiCount: 0, mergedCount: 0 });

  useEffect(() => {
    if (!user?.id || (user as any)?.employeeId || (user as any)?.employee_id) return;
    let active = true;
    apiService
      .getEmployeeById(user.id)
      .then((empData: any) => {
        if (!active || !empData) return;
        const code = empData.employee_id || empData.employeeId;
        if (code) setResolvedUserEmployeeCode(String(code));
      })
      .catch(() => {
        // Non-blocking: role may not have access to /employees/{id}
      });
    return () => {
      active = false;
    };
  }, [user]);

  const effectiveUser = React.useMemo(() => {
    if (!user) return null;
    if (!resolvedUserEmployeeCode || (user as any).employeeId || (user as any).employee_id) {
      return user;
    }
    return {
      ...user,
      employeeId: resolvedUserEmployeeCode,
    };
  }, [user, resolvedUserEmployeeCode]);

  // Fetch company employee directory for HR approver to resolve real requester names (First + Last Name)
  useEffect(() => {
    if (!isHrApprover) return;
    let isMounted = true;

    const extractEmployeeArray = (raw: unknown): unknown[] => {
      if (Array.isArray(raw)) return raw;
      if (raw && typeof raw === 'object') {
        const obj = raw as Record<string, unknown>;
        if (Array.isArray(obj.employees)) return obj.employees;
        if (Array.isArray(obj.data)) return obj.data;
      }
      return [];
    };

    const fetchEmployeesDirectory = async () => {
      let data: unknown[] = [];
      try {
        data = extractEmployeeArray(await apiService.getEmployees({ is_active: 'all' }));
      } catch (err) {
        console.debug('HR employee directory fetch (all) info:', err);
      }

      if (data.length === 0) {
        try {
          data = extractEmployeeArray(await apiService.getEmployees());
        } catch (err) {
          console.debug('HR employee directory fallback fetch info:', err);
        }
      }

      if (data.length > 0 && isMounted) {
        const map = buildEmployeeDirectoryMap(data);
        if (Object.keys(map).length > 0) {
          setEmployeesMap((prev) => ({ ...prev, ...map }));
        }
      }
    };

    fetchEmployeesDirectory();
    return () => {
      isMounted = false;
    };
  }, [isHrApprover]);

  // Enrich cached, placeholder ("Employee #ID"), or stale mismatched expense records whenever directory data arrives
  useEffect(() => {
    if (!isHrApprover) return;

    setAllExpenses((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if (!item) return item;
        const itemMeta = item as unknown as Record<string, unknown>;
        const submittedBy =
          itemMeta.submittedBy && typeof itemMeta.submittedBy === 'object'
            ? (itemMeta.submittedBy as Record<string, unknown>)
            : undefined;
        const hasAuthoritativeMatch = hasEmployeeDirectoryMatch(employeesMap, {
          userId: itemMeta.user_id ?? itemMeta.created_by ?? itemMeta.submitted_by ?? submittedBy?.user_id,
          employeeCode: item.employeeId ?? itemMeta.employee_id ?? submittedBy?.employee_id,
          recordId: submittedBy?.id,
          email: itemMeta.employee_email ?? itemMeta.user_email ?? submittedBy?.email,
        });
        const resolved = resolveExpenseEmployeeDetails(item, employeesMap, effectiveUser);
        const currentIsPlaceholder = isPlaceholderEmployeeName(item.employee);
        const nextHasRealName = !isPlaceholderEmployeeName(resolved.name);
        const nextEmployeeName =
          (currentIsPlaceholder && nextHasRealName) || (hasAuthoritativeMatch && nextHasRealName)
            ? resolved.name
            : item.employee || resolved.name;
        const nextEmployeeId = item.employeeId || resolved.employeeCode;
        const nextRole =
          item.role || (resolved.role ? String(resolved.role).toUpperCase() : undefined);
        const nextDepartment = item.department || resolved.department;

        if (
          nextEmployeeName !== item.employee ||
          nextEmployeeId !== item.employeeId ||
          nextRole !== item.role ||
          nextDepartment !== item.department
        ) {
          changed = true;
          return {
            ...item,
            employee: nextEmployeeName,
            ...(nextEmployeeId ? { employeeId: nextEmployeeId } : {}),
            ...(nextRole ? { role: nextRole } : {}),
            ...(nextDepartment ? { department: nextDepartment } : {}),
            ...(submittedBy && nextHasRealName
              ? { submittedBy: { ...submittedBy, name: nextEmployeeName } }
              : {}),
          };
        }
        return item;
      });
      return changed ? next : prev;
    });

    // Fallback individual lookup for any remaining placeholder names (e.g., Employee #4)
    const missingLookups = new Map<string, { lookupId: string; expenseId?: number }>();
    allExpenses.forEach((item) => {
      if (!item || !isPlaceholderEmployeeName(item.employee)) return;
      const itemMeta = item as unknown as Record<string, unknown>;
      const submittedBy =
        itemMeta.submittedBy && typeof itemMeta.submittedBy === 'object'
          ? (itemMeta.submittedBy as Record<string, unknown>)
          : undefined;
      const placeholderMatch =
        typeof item.employee === 'string' ? item.employee.trim().match(/^employee\s*#?(\d+)$/i) : null;
      const userCandidate =
        itemMeta.user_id ??
        itemMeta.created_by ??
        itemMeta.submitted_by ??
        submittedBy?.user_id ??
        placeholderMatch?.[1];
      const codeCandidate = item.employeeId ?? itemMeta.employee_id ?? submittedBy?.employee_id;
      const candidateId = userCandidate ?? submittedBy?.id ?? codeCandidate;
      const lookupId = candidateId !== undefined && candidateId !== null ? String(candidateId).trim() : '';
      if (
        !lookupId ||
        hasEmployeeDirectoryMatch(employeesMap, {
          userId: userCandidate,
          employeeCode: codeCandidate,
          recordId: submittedBy?.id,
          email: itemMeta.employee_email ?? itemMeta.user_email ?? submittedBy?.email,
        }) ||
        fetchedEmployeeLookupIdsRef.current.has(lookupId)
      ) {
        return;
      }

      const backendExpId = resolveBackendExpenseId(item) ?? undefined;
      missingLookups.set(lookupId, { lookupId, expenseId: backendExpId });
    });

    if (missingLookups.size === 0) return;

    missingLookups.forEach(({ lookupId }) => fetchedEmployeeLookupIdsRef.current.add(lookupId));
    let active = true;

    Promise.allSettled(
      Array.from(missingLookups.values()).map(async ({ lookupId, expenseId }) => {
        try {
          const empData = await apiService.getEmployeeById(lookupId);
          if (empData && typeof empData === 'object') {
            const empObj = empData as Record<string, unknown>;
            const hasExplicitUserId = empObj.user_id !== undefined || empObj.userId !== undefined;
            const normalizedEmp = hasExplicitUserId
              ? empObj
              : { ...empObj, id: empObj.id ?? lookupId };
            const built = buildEmployeeDirectoryMap([normalizedEmp]);
            if (Object.keys(built).length > 0) {
              return built;
            }
          }
        } catch {
          // Continue to detail endpoint fallback
        }

        if (expenseId) {
          try {
            const detailed = await expensesService.getExpenseById(expenseId);
            if (detailed) {
              const resolvedFromDetail = resolveExpenseEmployeeDetails(detailed, {}, effectiveUser);
              if (!isPlaceholderEmployeeName(resolvedFromDetail.name)) {
                return {
                  [`u:${lookupId}`]: {
                    ...resolvedFromDetail,
                    userId: resolvedFromDetail.userId ?? lookupId,
                  },
                };
              }
            }
          } catch {
            // Ignore detail fallback failure
          }
        }
        return null;
      })
    ).then((results) => {
      if (!active) return;
      const updates: Record<string, EmployeeDirectoryEntry> = {};
      results.forEach((res) => {
        if (res.status === 'fulfilled' && res.value) {
          Object.assign(updates, res.value);
        }
      });
      if (Object.keys(updates).length > 0) {
        setEmployeesMap((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      active = false;
    };
  }, [isHrApprover, allExpenses, employeesMap, effectiveUser]);

  // Fetch expenses from Backend API (reused on mount, HR Approval tab activation, and focus sync)
  const refreshExpensesFromApi = useCallback(async () => {
    if (!effectiveUser) return;
    try {
      const res = await expensesService.getAllExpenses({ limit: 100 });
      if (!isMountedRef.current) return;
      const deletedIds = getDeletedExpenseIds();
      const apiCount = Array.isArray(res?.expenses) ? res.expenses.length : 0;

      // When backend returns 403 Forbidden for employee/non-admin roles, preserve existing cached records
      if (res?.restricted) {
        let mergedCount = 0;
        setAllExpenses((prev) => {
          const next = sortAndDedupeExpenses(
            mergeApiExpensesWithStorage([], prev, {
              deletedIds,
              isRestricted: true,
            })
          );
          mergedCount = next.length;
          return next;
        });
        setApiDiagnostics({
          apiStatus: res.statusCode ?? 403,
          restricted: true,
          apiCount: 0,
          mergedCount,
        });
        return;
      }

      if (res && Array.isArray(res.expenses)) {
        const mapped: ExpenseItem[] = res.expenses.map((e: ExpenseOut) => {
          const d = new Date(e.expense_date);
          const formattedDate = !isNaN(d.getTime())
            ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
            : e.expense_date;
          let statusCapitalized: 'Approved' | 'Pending' | 'Rejected' = 'Pending';
          const st = (e.status || '').toLowerCase();
          if (st === 'approved') statusCapitalized = 'Approved';
          else if (st === 'rejected') statusCapitalized = 'Rejected';

          const ownerId = e.user_id ?? e.created_by ?? e.submitted_by ?? e.userId;
          const ownerEmployeeId = e.employee_id ?? e.employeeId ?? undefined;
          const resolved = resolveExpenseEmployeeDetails(e, employeesMapRef.current, effectiveUser);
          const resolvedCode = resolved.employeeCode ?? (ownerEmployeeId ? String(ownerEmployeeId) : undefined);

          const numericExpenseId = Number(e.expense_id ?? (e as any).id);
          const currentSlug = localStorage.getItem('company_slug') || undefined;

          return {
            id: numericExpenseId,
            expense_id: numericExpenseId,
            companySlug: currentSlug,
            user_id: e.user_id ?? resolved.userId,
            employee_id: ownerEmployeeId ?? resolvedCode,
            employeeId: resolvedCode ?? (ownerId !== undefined && ownerId !== null ? String(ownerId) : undefined),
            created_by: e.created_by,
            submitted_by: e.submitted_by,
            employee: resolved.name,
            role: resolved.role ? String(resolved.role).toUpperCase() : undefined,
            department: resolved.department || undefined,
            category: (e.category || 'miscellaneous') as any,
            description: e.description || '',
            amount: typeof e.amount === 'string' ? parseFloat(e.amount) || 0 : (e.amount || 0),
            date: formattedDate,
            expenseDate: e.expense_date,
            createdAt: e.created_at || e.expense_date,
            status: statusCapitalized,
            paymentMethod: e.payment_mode || 'UPI',
            receiptName: undefined,
            subCategory: e.sub_category,
            vendorName: e.client_name || undefined,
            costCenter: e.cost_center || undefined,
            projectClient: e.project_name || undefined,
            submittedBy: {
              id: ownerId ?? ownerEmployeeId ?? resolvedCode,
              user_id: e.user_id ?? resolved.userId,
              employee_id: ownerEmployeeId ?? resolvedCode,
              name: !isPlaceholderEmployeeName(resolved.name) ? resolved.name : undefined,
              email: resolved.email,
              role: resolved.role,
            }
          } as any;
        });

        let mergedCount = 0;
        setAllExpenses((prev) => {
          let currentStored: ExpenseItem[] = [];
          try {
            const raw = localStorage.getItem(EXPENSES_STORAGE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) currentStored = parsed;
            }
          } catch {
            currentStored = [];
          }
          const baseLocal = currentStored.length > 0 ? currentStored : prev;
          const next = sortAndDedupeExpenses(
            mergeApiExpensesWithStorage(mapped, baseLocal, {
              deletedIds,
              isRestricted: false,
            })
          );
          mergedCount = next.length;
          return next;
        });

        setApiDiagnostics({
          apiStatus: res.statusCode ?? 200,
          restricted: false,
          apiCount,
          mergedCount,
        });
      }
    } catch (err: any) {
      if (import.meta.env.DEV) {
        console.debug('[EmployeeExpenses] API fetch error:', {
          status: err?.status,
          role: userRole,
        });
      }
    }
  }, [effectiveUser, userRole]);

  useEffect(() => {
    if (!effectiveUser) return;
    refreshExpensesFromApi();
  }, [effectiveUser, refreshExpensesFromApi]);

  // Auto-refresh HR Expense Approval queue when opening the tab or returning focus to the page
  useEffect(() => {
    if (!isHrApprover || activeTab !== 'approval' || !effectiveUser) return;
    refreshExpensesFromApi();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      refreshExpensesFromApi();
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [isHrApprover, activeTab, effectiveUser, refreshExpensesFromApi]);

  // Logged in user identifiers (kept non-empty for UI/form metadata)
  const currentUserName = effectiveUser?.name?.trim() || '';
  const currentUserEmail = effectiveUser?.email?.trim() || '';
  const currentUserId = effectiveUser?.id ? String(effectiveUser.id) : '';

  // Filter strictly to the logged-in user's own historical + new expenses
  const userExpenses = allExpenses.filter((item) => isExpenseOwnedByUser(item, effectiveUser));

  // Filters state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [dateFilterOption, setDateFilterOption] = useState<string>('all');
  const [customFromDate, setCustomFromDate] = useState<string>('');
  const [customToDate, setCustomToDate] = useState<string>('');
  const [appliedCustomFromDate, setAppliedCustomFromDate] = useState<string>('');
  const [appliedCustomToDate, setAppliedCustomToDate] = useState<string>('');
  const [categoriesList, setCategoriesList] = useState<{ value: string; label: string }[]>(EXPENSE_CATEGORIES);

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
    setTransactionsCurrentPage(1);
  };

  // Fetch dynamic categories from GET /{company_slug}/expenses/categories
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
        console.warn('EmployeeExpensesPage categories fetch warning:', err);
      }
    };
    fetchCategories();
    return () => {
      isMounted = false;
    };
  }, []);

  // Add Expense Dialog state
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);

  // Action dialog states
  const [viewExpense, setViewExpense] = useState<ExpenseItem | null>(null);
  const [editExpense, setEditExpense] = useState<ExpenseItem | null>(null);
  const [deleteExpenseId, setDeleteExpenseId] = useState<number | null>(null);

  // Handle deep-link navigation from Expense notifications (?tab=approval&expenseId=...)
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const expenseIdParam = searchParams.get('expenseId');

    if (isHrApprover && (tabParam === 'my' || tabParam === 'approval')) {
      setActiveTab(tabParam);
    }

    if (!expenseIdParam && !tabParam) return;

    if (expenseIdParam) {
      const matched = allExpenses.find((item) => String(item.id) === String(expenseIdParam));
      if (matched) {
        if (isHrApprover && tabParam === 'approval' && isRestrictedFromHrApproval(matched, effectiveUser)) {
          setActiveTab('my');
        }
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

              let resolvedReceiptName: string | undefined = undefined;
              let resolvedDocuments: ExpenseDocumentResponse[] = [];
              try {
                const docs = await expensesService.getExpenseDocuments(detailed.expense_id);
                if (Array.isArray(docs) && docs.length > 0) {
                  resolvedDocuments = docs;
                  if (docs[0]?.document_name) {
                    resolvedReceiptName = docs[0].document_name;
                  }
                }
              } catch {
                // ignore doc lookup failure
              }

              if (isHrApprover && tabParam === 'approval' && isRestrictedFromHrApproval(detailed, effectiveUser)) {
                setActiveTab('my');
              }

              setViewExpense({
                id: detailed.expense_id,
                expense_id: detailed.expense_id,
                user_id: detailed.user_id,
                employee_id: detailed.employee_id,
                created_by: detailed.created_by,
                submitted_by: detailed.submitted_by,
                employee: detailed.employee_name || detailed.user_name || effectiveUser?.name || 'Staff Member',
                category: (detailed.category || 'miscellaneous') as any,
                description: detailed.description || '',
                amount: typeof detailed.amount === 'string' ? parseFloat(detailed.amount) || 0 : (detailed.amount || 0),
                date: formattedDate,
                status: statusCapitalized,
                paymentMethod: detailed.payment_mode || 'UPI',
                receiptName: resolvedReceiptName,
                documents: resolvedDocuments,
                subCategory: detailed.sub_category || undefined,
                vendorName: detailed.client_name || undefined,
                costCenter: detailed.cost_center || undefined,
                projectClient: detailed.project_name || undefined,
                createdAt: detailed.created_at || undefined,
                expenseDate: detailed.expense_date || undefined,
                submittedBy: {
                  id: detailed.user_id ?? detailed.created_by ?? detailed.submitted_by ?? detailed.employee_id,
                  user_id: detailed.user_id,
                  employee_id: detailed.employee_id,
                  name: detailed.employee_name || detailed.user_name || effectiveUser?.name,
                  email: detailed.employee_email || detailed.user_email || effectiveUser?.email,
                  role: detailed.employee_role || detailed.role,
                },
              } as any);
            }
          })
          .catch((err) => console.warn('EmployeeExpensesPage failed to open notification expense:', err))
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
  }, [searchParams, allExpenses, isHrApprover]);

  // Open Expense Details dialog and fetch full record from GET /{company_slug}/expenses/{expense_id}
  const handleOpenViewExpense = async (expense: ExpenseItem) => {
    setViewExpense(expense);
    if (!expense?.id || expense.id > 1_000_000_000_000) return; // Skip local timestamp IDs

    try {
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

        let resolvedReceiptName: string | undefined = expense.receiptName;
        let resolvedDocuments: ExpenseDocumentResponse[] =
          Array.isArray(expense.documents) ? expense.documents : [];
        try {
          const docs = await expensesService.getExpenseDocuments(detailed.expense_id);
          if (Array.isArray(docs) && docs.length > 0) {
            resolvedDocuments = docs;
            if (docs[0]?.document_name) {
              resolvedReceiptName = docs[0].document_name;
            }
          }
        } catch {
          // ignore doc lookup failure and keep existing metadata
        }

        setViewExpense((prev) => ({
          ...(prev || expense),
          id: detailed.expense_id,
          employee: detailed.employee_name || detailed.user_name || prev?.employee || expense.employee,
          category: (detailed.category || prev?.category || expense.category) as any,
          description: detailed.description || prev?.description || expense.description,
          amount: typeof detailed.amount === 'string' ? parseFloat(detailed.amount) || 0 : (detailed.amount ?? expense.amount),
          date: formattedDate,
          status: statusCapitalized,
          paymentMethod: detailed.payment_mode || prev?.paymentMethod || expense.paymentMethod || 'UPI',
          receiptName: resolvedReceiptName || prev?.receiptName,
          documents: resolvedDocuments.length > 0 ? resolvedDocuments : prev?.documents,
          subCategory: detailed.sub_category || prev?.subCategory || expense.subCategory,
          vendorName: resolvedVendorName,
          costCenter: detailed.cost_center || prev?.costCenter || expense.costCenter,
          projectClient: detailed.project_name || prev?.projectClient || expense.projectClient,
          createdAt: detailed.created_at || prev?.createdAt || expense.createdAt,
          expenseDate: detailed.expense_date || prev?.expenseDate || expense.expenseDate,
        }));
      }
    } catch (err) {
      console.warn('EmployeeExpensesPage GET /expenses/{expense_id} warning:', err);
    }
  };

  // Safe Filter Logic for My Expenses
  const filteredUserExpenses = userExpenses.filter((item) => {
    if (!item) return false;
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

  // Expense Transactions Pagination (default 10 records per page)
  const [transactionsCurrentPage, setTransactionsCurrentPage] = useState(1);
  const [transactionsItemsPerPage, setTransactionsItemsPerPage] = useState(10);

  const transactionsTotalPages = Math.ceil(filteredUserExpenses.length / transactionsItemsPerPage) || 1;
  const safeTransactionsPage = Math.min(Math.max(1, transactionsCurrentPage), transactionsTotalPages);
  const transactionsStartIndex = (safeTransactionsPage - 1) * transactionsItemsPerPage;
  const paginatedUserExpenses = filteredUserExpenses.slice(
    transactionsStartIndex,
    transactionsStartIndex + transactionsItemsPerPage
  );

  const handleTransactionsItemsPerPageChange = (nextItemsPerPage: number) => {
    setTransactionsItemsPerPage(nextItemsPerPage);
    setTransactionsCurrentPage(1);
  };

  // Reset pagination to page 1 when expense data changes or filters are applied
  useEffect(() => {
    setTransactionsCurrentPage(1);
  }, [
    searchQuery,
    selectedCategory,
    selectedStatus,
    dateFilterOption,
    appliedCustomFromDate,
    appliedCustomToDate,
    allExpenses,
  ]);

  // Handle page boundaries cleanly if records are deleted or filtered out
  useEffect(() => {
    if (transactionsCurrentPage > transactionsTotalPages) {
      setTransactionsCurrentPage(Math.max(1, transactionsTotalPages));
    }
  }, [transactionsTotalPages, transactionsCurrentPage]);

  // Non-sensitive diagnostic visibility trace (only detailed in DEV mode)
  useEffect(() => {
    if (!effectiveUser || !import.meta.env.DEV) return;
    console.debug('[EmployeeExpenses Diagnostics]', {
      userId: effectiveUser.id,
      employeeCode: (effectiveUser as any).employeeId || (effectiveUser as any).employee_id || null,
      role: userRole,
      apiStatus: apiDiagnostics.apiStatus ?? 'pending',
      restricted: apiDiagnostics.restricted ?? null,
      apiRecordCount: apiDiagnostics.apiCount,
      totalMergedCount: allExpenses.length,
      ownedRecordCount: userExpenses.length,
      displayedRecordCount: filteredUserExpenses.length,
    });
  }, [
    effectiveUser,
    userRole,
    apiDiagnostics,
    allExpenses.length,
    userExpenses.length,
    filteredUserExpenses.length,
  ]);

  // Calculate totals for logged-in user only
  const totalExpensesAmount = userExpenses.reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const thisMonthStr = new Date().toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  const thisMonthAmount = userExpenses
    .filter((item) => item.date && (item.date.includes(thisMonthStr) || item.date.includes('Sep 2026') || item.date.includes('Oct 2026')))
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const pendingExpensesAmount = userExpenses
    .filter((item) => item.status === 'Pending')
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);
  const approvedExpensesAmount = userExpenses
    .filter((item) => item.status === 'Approved')
    .reduce((acc, curr) => acc + (curr.amount || 0), 0);

  // HR Expense Approval derived lists (strictly scoped to Approve & Reject only)
  // HR cannot review/approve/reject their own expenses or any HR/Admin expense requests (those go directly to Admin).
  const isRestrictedFromHrApproval = (item: any, currentUser: any): boolean => {
    if (!item) return true;
    if (isExpenseOwnedByUser(item, currentUser)) return true;
    const rawReqRole = item?.role || item?.employee_role || item?.submittedBy?.role;
    if (rawReqRole) {
      const reqRole = normalizeRole(String(rawReqRole));
      if (reqRole === 'hr' || reqRole === 'admin') return true;
    }
    return false;
  };

  const currentCompanySlug =
    typeof localStorage !== 'undefined' ? (localStorage.getItem('company_slug') || '').trim().toLowerCase() : '';
  const pendingApprovalRequests = isHrApprover
    ? sortAndDedupeExpenses(
      allExpenses.filter((item) => {
        if (!item) return false;
        const itemSlug = typeof (item as any).companySlug === 'string' ? (item as any).companySlug.trim().toLowerCase() : '';
        if (itemSlug && currentCompanySlug && itemSlug !== currentCompanySlug) return false;
        if (isRestrictedFromHrApproval(item, effectiveUser)) return false;
        return (item.status || '').toLowerCase() === 'pending';
      })
    )
    : [];
  const pendingTotalPages = Math.ceil(pendingApprovalRequests.length / pendingItemsPerPage) || 1;
  const safePendingPage = Math.min(Math.max(1, pendingCurrentPage), pendingTotalPages);
  const pendingStartIndex = (safePendingPage - 1) * pendingItemsPerPage;
  const paginatedPendingRequests = pendingApprovalRequests.slice(
    pendingStartIndex,
    pendingStartIndex + pendingItemsPerPage
  );
  const recentDecisionExpenses = isHrApprover
    ? sortAndDedupeExpenses(
      allExpenses.filter((item) => {
        if (!item) return false;
        const itemSlug = typeof (item as any).companySlug === 'string' ? (item as any).companySlug.trim().toLowerCase() : '';
        if (itemSlug && currentCompanySlug && itemSlug !== currentCompanySlug) return false;
        if (isRestrictedFromHrApproval(item, effectiveUser)) return false;
        const st = (item.status || '').toLowerCase();
        return st === 'approved' || st === 'rejected';
      })
    )
    : [];

  const filteredRecentDecisionExpenses = useMemo(() => {
    const todayStr = getTodayYMD();
    const now = new Date();
    const dayOfWeek = now.getDay();
    const weekStartDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek);
    const weekStartStr = `${weekStartDate.getFullYear()}-${String(weekStartDate.getMonth() + 1).padStart(2, '0')}-${String(weekStartDate.getDate()).padStart(2, '0')}`;
    const monthStartStr = `${todayStr.slice(0, 7)}-01`;
    const threeMonthsAgoStr = getPastMonthsYMD(3);

    return recentDecisionExpenses.filter((item) => {
      if (decisionsStatusFilter !== 'All Status') {
        if ((item.status || '').toLowerCase() !== decisionsStatusFilter.toLowerCase()) {
          return false;
        }
      }

      if (decisionsDurationFilter !== 'All History') {
        const expenseYMD = getExpenseDateYMD(item);
        if (!expenseYMD) return false;

        if (decisionsDurationFilter === 'Today') {
          if (expenseYMD !== todayStr) return false;
        } else if (decisionsDurationFilter === 'This Week') {
          if (expenseYMD < weekStartStr || expenseYMD > todayStr) return false;
        } else if (decisionsDurationFilter === 'This Month') {
          if (expenseYMD < monthStartStr || expenseYMD > todayStr) return false;
        } else if (decisionsDurationFilter === 'Last 3 Months') {
          if (expenseYMD < threeMonthsAgoStr || expenseYMD > todayStr) return false;
        }
      }

      return true;
    });
  }, [recentDecisionExpenses, decisionsDurationFilter, decisionsStatusFilter]);

  const recentDecisionsTotalPages = Math.ceil(filteredRecentDecisionExpenses.length / recentDecisionsItemsPerPage) || 1;
  const safeRecentDecisionsPage = Math.min(Math.max(1, recentDecisionsCurrentPage), recentDecisionsTotalPages);
  const recentDecisionsStartIndex = (safeRecentDecisionsPage - 1) * recentDecisionsItemsPerPage;
  const paginatedRecentDecisionExpenses = filteredRecentDecisionExpenses.slice(
    recentDecisionsStartIndex,
    recentDecisionsStartIndex + recentDecisionsItemsPerPage
  );

  useEffect(() => {
    setPendingCurrentPage(1);
  }, [pendingApprovalRequests.length]);

  useEffect(() => {
    if (pendingCurrentPage > pendingTotalPages) {
      setPendingCurrentPage(Math.max(1, pendingTotalPages));
    }
  }, [pendingTotalPages, pendingCurrentPage]);

  useEffect(() => {
    setRecentDecisionsCurrentPage(1);
  }, [decisionsDurationFilter, decisionsStatusFilter, recentDecisionExpenses.length]);

  useEffect(() => {
    if (recentDecisionsCurrentPage > recentDecisionsTotalPages) {
      setRecentDecisionsCurrentPage(Math.max(1, recentDecisionsTotalPages));
    }
  }, [recentDecisionsTotalPages, recentDecisionsCurrentPage]);

  const isComponentMountedRef = useRef(true);
  useEffect(() => {
    isComponentMountedRef.current = true;
    return () => {
      isComponentMountedRef.current = false;
    };
  }, []);

  const visiblePendingApprovalIdsKey = paginatedPendingRequests
    .map((req) => resolveBackendExpenseId(req))
    .filter((id): id is number => id !== null)
    .join(',');

  // Hydrate document metadata for HR pending approval cards
  useEffect(() => {
    if (!isHrApprover || activeTab !== 'approval' || !visiblePendingApprovalIdsKey) return;
    const idsToFetch = visiblePendingApprovalIdsKey
      .split(',')
      .map(Number)
      .filter((id) => id > 0 && !fetchedApprovalDocIdsRef.current.has(id));

    if (idsToFetch.length === 0) return;

    idsToFetch.forEach((id) => fetchedApprovalDocIdsRef.current.add(id));
    setApprovalDocStatusByExpenseId((prev) => {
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
      setApprovalDocsByExpenseId((prev) => ({ ...prev, ...docsUpdates }));
      setApprovalDocStatusByExpenseId((prev) => ({ ...prev, ...statusUpdates }));
    });
  }, [isHrApprover, activeTab, visiblePendingApprovalIdsKey]);

  // HR Approve / Reject Handlers (strictly Approve & Reject permissions only)
  const handleHrApprove = async (id: number) => {
    if (!isHrApprover || !canApproveOrRejectExpense(effectiveUser?.role)) {
      toast({
        title: 'Permission Denied',
        description: 'You do not have permission to approve expenses.',
        variant: 'destructive',
      });
      return;
    }
    if (processingApprovalId === id) return;
    setProcessingApprovalId(id);

    try {
      const targetExpense = allExpenses.find(
        (e) => Number(e.id) === Number(id) || Number((e as any).expense_id) === Number(id)
      );
      if (!targetExpense) {
        toast({
          title: 'Expense Not Found',
          description: 'Expense record not found.',
          variant: 'destructive',
        });
        return;
      }

      if (isRestrictedFromHrApproval(targetExpense, effectiveUser)) {
        toast({
          title: 'Action Not Permitted',
          description: 'HR cannot approve or reject their own or other HR expense requests. These requests must be approved by Admin.',
          variant: 'destructive',
        });
        return;
      }

      const backendId = resolveBackendExpenseId(targetExpense) ?? resolveBackendExpenseId(id);
      if (!backendId) {
        toast({
          title: 'Expense Not Found',
          description: 'This expense record does not have a valid server ID and cannot be approved.',
          variant: 'destructive',
        });
        return;
      }

      const docCheck = await verifyExpenseHasSupportingDocument(targetExpense);
      if (docCheck.error) {
        toast({
          title: 'Document Verification Failed',
          description: docCheck.error,
          variant: 'destructive',
        });
        return;
      }
      if (!docCheck.hasReceipt) {
        toast({
          title: 'Supporting Document Required',
          description:
            'Approval cannot proceed until the required supporting document (receipt / bill) is attached by employee.',
          variant: 'destructive',
        });
        return;
      }

      const res = await expensesService.approveExpense(
        backendId,
        { approved_amount: Number(targetExpense.amount) },
        effectiveUser?.role
      );

      const updatedExpense: ExpenseItem = {
        ...targetExpense,
        id: backendId,
        status: 'Approved',
        approvedAmount: (res as any)?.approved_amount ?? targetExpense.amount,
      } as any;

      setAllExpenses((prev) =>
        prev.map((item) =>
          Number(item.id) === Number(targetExpense.id) || Number(item.id) === backendId
            ? updatedExpense
            : item
        )
      );

      window.dispatchEvent(new Event('staffly_expenses_updated'));

      toast({
        title: 'Expense Approved',
        description: `Expense request of ₹${Number(targetExpense.amount || 0).toLocaleString('en-IN')} for ${targetExpense.employee} has been approved.`,
      });
    } catch (err: any) {
      console.error('HR approveExpense error:', err);
      toast({
        title: err?.status === 404 ? 'Expense Not Found' : 'Approval Failed',
        description: err?.message || 'Failed to approve expense request.',
        variant: 'destructive',
      });
    } finally {
      setProcessingApprovalId(null);
    }
  };

  const handleHrReject = async (id: number) => {
    if (!isHrApprover || !canApproveOrRejectExpense(effectiveUser?.role)) {
      toast({
        title: 'Permission Denied',
        description: 'You do not have permission to reject expenses.',
        variant: 'destructive',
      });
      return;
    }
    if (processingApprovalId === id) return;
    setProcessingApprovalId(id);

    try {
      const targetExpense = allExpenses.find(
        (e) => Number(e.id) === Number(id) || Number((e as any).expense_id) === Number(id)
      );
      if (!targetExpense) {
        toast({
          title: 'Expense Not Found',
          description: 'Expense record not found.',
          variant: 'destructive',
        });
        return;
      }

      if (isRestrictedFromHrApproval(targetExpense, effectiveUser)) {
        toast({
          title: 'Action Not Permitted',
          description: 'HR cannot approve or reject their own or other HR expense requests. These requests must be approved by Admin.',
          variant: 'destructive',
        });
        return;
      }

      const backendId = resolveBackendExpenseId(targetExpense) ?? resolveBackendExpenseId(id);
      if (!backendId) {
        toast({
          title: 'Expense Not Found',
          description: 'This expense record does not have a valid server ID and cannot be rejected.',
          variant: 'destructive',
        });
        return;
      }

      const docCheck = await verifyExpenseHasSupportingDocument(targetExpense);
      if (docCheck.error) {
        toast({
          title: 'Document Verification Failed',
          description: docCheck.error,
          variant: 'destructive',
        });
        return;
      }
      if (!docCheck.hasReceipt) {
        toast({
          title: 'Supporting Document Required',
          description:
            'Rejection cannot proceed until the required supporting document is attached by employee.',
          variant: 'destructive',
        });
        return;
      }

      const res = await expensesService.rejectExpense(
        backendId,
        { rejection_reason: 'Rejected by HR' },
        effectiveUser?.role
      );

      const updatedExpense: ExpenseItem = {
        ...targetExpense,
        id: backendId,
        status: 'Rejected',
        rejectionReason: (res as any)?.rejection_reason || 'Rejected by HR',
      } as any;

      setAllExpenses((prev) =>
        prev.map((item) =>
          Number(item.id) === Number(targetExpense.id) || Number(item.id) === backendId
            ? updatedExpense
            : item
        )
      );

      window.dispatchEvent(new Event('staffly_expenses_updated'));

      toast({
        title: 'Expense Rejected',
        description: `Expense request of ₹${Number(targetExpense.amount || 0).toLocaleString('en-IN')} for ${targetExpense.employee} has been rejected.`,
        variant: 'destructive',
      });
    } catch (err: any) {
      console.error('HR rejectExpense error:', err);
      toast({
        title: err?.status === 404 ? 'Expense Not Found' : 'Rejection Failed',
        description: err?.message || 'Failed to reject expense request.',
        variant: 'destructive',
      });
    } finally {
      setProcessingApprovalId(null);
    }
  };

  // Edit Expense submit (scoped strictly to the logged-in user's own pending records)
  const handleUpdateExpenseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editExpense) return;
    if (!isExpenseOwnedByUser(editExpense, effectiveUser)) {
      toast({
        title: 'Permission Denied',
        description: 'You can only edit your own pending expense requests.',
        variant: 'destructive',
      });
      setEditExpense(null);
      return;
    }

    let updatedRecord: ExpenseItem = { ...editExpense };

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

          setAllExpenses(allExpenses.map((item) => (item.id === editExpense.id ? updatedRecord : item)));
          try {
            const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (Array.isArray(parsed)) {
                const updatedStorage = parsed.map((item: any) => (item.id === editExpense.id ? updatedRecord : item));
                localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updatedStorage));
              }
            }
          } catch {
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
        console.warn('EmployeeExpensesPage updateExpense error:', apiErr);
        const errMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : '');
        toast({
          title: 'Update Failed',
          description: errMsg || 'Failed to update expense record on server.',
          variant: 'destructive',
        });
        return; // Stop execution: do not update local state or show false success toast if API fails
      }
    }

    setAllExpenses(allExpenses.map((item) => (item.id === editExpense.id ? updatedRecord : item)));
    setEditExpense(null);

    toast({
      title: 'Expense Updated',
      description: 'The expense transaction has been updated successfully.',
    });
  };

  // Delete Expense confirm (scoped strictly to the logged-in user's own pending records)
  const handleConfirmDelete = async () => {
    if (deleteExpenseId === null) return;
    const target = allExpenses.find((e) => Number(e.id) === Number(deleteExpenseId));
    if (target && !isExpenseOwnedByUser(target, effectiveUser)) {
      toast({
        title: 'Permission Denied',
        description: 'You can only delete your own pending expense requests.',
        variant: 'destructive',
      });
      setDeleteExpenseId(null);
      return;
    }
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

    const removeLocally = () => {
      recordDeletedExpenseId(idToDelete);
      setAllExpenses((prev) => prev.filter((item) => Number(item.id) !== idToDelete));
      try {
        const saved = localStorage.getItem(EXPENSES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const updated = parsed.filter((item: any) => Number(item.id) !== idToDelete);
            localStorage.setItem(EXPENSES_STORAGE_KEY, JSON.stringify(updated));
          }
        }
      } catch {
        // ignore
      }
      window.dispatchEvent(new Event('staffly_expenses_updated'));
    };

    // If local-only temporary timestamp ID (> 1,000,000,000,000)
    if (idToDelete > 1_000_000_000_000) {
      removeLocally();
      toast({
        title: 'Expense Deleted',
        description: 'The expense record has been removed.',
      });
      return;
    }

    try {
      // Call DELETE /{company_slug}/expenses/{expense_id}
      const res = await expensesService.deleteExpense(idToDelete);
      removeLocally();

      toast({
        title: 'Expense Deleted',
        description: res?.message || 'Expense deleted successfully.',
      });
    } catch (apiErr: any) {
      console.error('EmployeeExpensesPage deleteExpense error:', apiErr);
      const errMsg = apiErr?.message || (typeof apiErr === 'string' ? apiErr : '');
      const isNotFound = apiErr?.status === 404 || errMsg.includes('404') || errMsg.toLowerCase().includes('not found');
      const isConflict = apiErr?.status === 409 || errMsg.includes('409') || errMsg.toLowerCase().includes('conflict');

      const isForbidden = apiErr?.status === 403 || errMsg.includes('403') || errMsg.toLowerCase().includes('not permitted') || errMsg.toLowerCase().includes('forbidden');

      if (isNotFound) {
        removeLocally();
        toast({
          title: 'Expense Deleted',
          description: 'The expense record has been removed.',
        });
      } else if (isForbidden) {
        // Backend restricts DELETE permissions on server for certain roles; remove locally so UI stays clean and synced
        removeLocally();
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
        onAddExpense={() => setIsAddDialogOpen(true)}
      />

      {/* HR TAB SWITCHER (My Expenses vs Expense Approval - Approve/Reject ONLY) */}
      {isHrApprover && (
        <div className="w-full max-w-[540px] mx-auto min-h-[46px] bg-white dark:bg-slate-900 border border-[#111111] dark:border-slate-700 rounded-[20px] p-[4px] box-border flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('my')}
            className={`flex-1 h-[38px] min-w-[100px] flex items-center justify-center gap-2 rounded-[16px] font-semibold text-[14px] md:text-[15px] transition-all duration-200 cursor-pointer select-none border box-border ${activeTab === 'my'
              ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
              : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
              }`}
          >
            <Wallet className={`w-4 h-4 stroke-[2] ${activeTab === 'my' ? 'text-white' : ''}`} />
            <span>My Expenses</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('approval')}
            className={`flex-1 h-[38px] min-w-[100px] flex items-center justify-center gap-2 rounded-[16px] font-semibold text-[14px] md:text-[15px] transition-all duration-200 cursor-pointer select-none border box-border ${activeTab === 'approval'
              ? 'bg-[#4545E9] text-white border-[#3154D8] font-bold shadow-none'
              : 'bg-white dark:bg-slate-900 text-gray-800 dark:text-gray-200 border-[#D1D5DB] dark:border-slate-700 hover:bg-[#EEF2FF] dark:hover:bg-slate-800 hover:border-[#4545E9] hover:text-[#4545E9]'
              }`}
          >
            <ShieldCheck className={`w-4 h-4 stroke-[2] ${activeTab === 'approval' ? 'text-white' : ''}`} />
            <span>Expense Approval</span>
            {pendingApprovalRequests.length > 0 && (
              <span className="ml-1 px-2 py-0.5 text-[11px] font-extrabold rounded-full bg-amber-400 text-black">
                {pendingApprovalRequests.length}
              </span>
            )}
          </button>
        </div>
      )}

      {/* 2. TAB CONTENT AREA - MY EXPENSES */}
      {(!isHrApprover || activeTab === 'my') && (
        <div className="bg-white dark:bg-slate-900 border-2 border-black dark:border-slate-700 rounded-[28px] md:rounded-[30px] p-6 md:p-8 shadow-none space-y-6">
          {/* Section Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-2xl md:text-3xl font-bold text-black dark:text-white tracking-tight">
                Expense Transactions
              </h2>
              <p className="text-sm font-semibold text-gray-600 dark:text-gray-400 mt-1">
                View and manage your expense records
              </p>
            </div>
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
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[125px] whitespace-nowrap">
                      Date
                    </TableHead>
                    {showEmployeeColumn && (
                      <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[150px] whitespace-nowrap">
                        Employee
                      </TableHead>
                    )}
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[195px] whitespace-nowrap">
                      Category
                    </TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center">
                      Description
                    </TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[125px] whitespace-nowrap">
                      Amount
                    </TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center w-[120px] whitespace-nowrap">
                      Status
                    </TableHead>
                    <TableHead className="font-bold text-black dark:text-white text-sm py-3.5 px-3 text-center min-w-[150px] w-[165px] whitespace-nowrap">
                      Actions
                      </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUserExpenses.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={showEmployeeColumn ? 7 : 6} className="text-center py-10 text-gray-500 font-semibold">
                        No expense records found matching your filters.
                      </TableCell>
                    </TableRow>
                  ) : (
                    paginatedUserExpenses.map((expense) => (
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
                              className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-gray-700 dark:text-gray-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                              title="View Details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            {canViewExpenseDocuments(expense, effectiveUser) &&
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
                                  className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[#4545E9] dark:text-[#818cf8] hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors shrink-0 disabled:opacity-50"
                                  title="Download Document"
                                >
                                  {downloadingDocId === expense.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Download className="w-4 h-4" />
                                  )}
                                </button>
                              )}
                            {expense.status && expense.status.toLowerCase() === 'pending' ? (
                              <button
                                onClick={() => setEditExpense(expense)}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors shrink-0"
                                title="Edit Expense"
                              >
                                <SquarePen className="w-4 h-4" />
                              </button>
                            ) : null}
                            {expense.status && expense.status.toLowerCase() === 'pending' ? (
                              <button
                                onClick={() => setDeleteExpenseId(expense.id)}
                                className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0"
                                title="Delete Expense"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Pagination for Expense Transactions */}
          <ExpensePagination
            currentPage={safeTransactionsPage}
            totalItems={filteredUserExpenses.length}
            itemsPerPage={transactionsItemsPerPage}
            onPageChange={setTransactionsCurrentPage}
            onItemsPerPageChange={handleTransactionsItemsPerPageChange}
            entriesLabel="records"
            keyPrefix="transactions"
          />
        </div>
      )}

      {/* 3. HR EXPENSE APPROVAL TAB (Approve & Reject ONLY; no Edit/Delete/Pay/Admin controls) */}
      {isHrApprover && activeTab === 'approval' && (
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
              <div className="space-y-4">
                {pendingApprovalRequests.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground border-2 border-dashed border-gray-200 dark:border-slate-800 rounded-xl">
                    <CheckCircle2 className="h-10 w-10 mx-auto mb-2 opacity-40 text-emerald-500" />
                    <p className="font-semibold text-sm">No pending expense requests to review</p>
                  </div>
                ) : (
                  paginatedPendingRequests.map((request) => {
                    const reqBackendId = resolveBackendExpenseId(request);
                    const backendDocs =
                      (reqBackendId ? approvalDocsByExpenseId[reqBackendId] : undefined) ??
                      (Array.isArray((request as any).documents) ? (request as any).documents : []);
                    const validDoc = backendDocs.find(
                      (d: ExpenseDocumentResponse) =>
                        d &&
                        (Boolean(d.document_id) ||
                          (d.document_name &&
                            !isDummyExpenseDocumentName(d.document_name, (request as any).invoiceNumber)))
                    );
                    const docStatus = reqBackendId ? approvalDocStatusByExpenseId[reqBackendId] : undefined;
                    const localValidName =
                      !reqBackendId &&
                        request.receiptName &&
                        !isDummyExpenseDocumentName(request.receiptName, (request as any).invoiceNumber)
                        ? request.receiptName
                        : undefined;
                    const displayDocName = validDoc?.document_name || localValidName;

                    return (
                      <div
                        key={request.id}
                        className="border-2 border-[#000000] dark:border-slate-700 rounded-xl p-4 sm:p-5 transition-all duration-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 bg-white dark:bg-slate-900 overflow-hidden"
                      >
                        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 lg:gap-6">
                          <div className="space-y-2.5 flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <User className="h-4 w-4 flex-shrink-0 text-black dark:text-white" />
                              <span className="text-[14px] font-black text-black dark:text-white">
                                {request.employee || 'Staff Member'}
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
                                <span>{(request as any).department || 'General'}</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Calendar className="h-3.5 w-3.5 flex-shrink-0 text-slate-600 dark:text-slate-400" />
                                <span>{request.date}</span>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="font-bold text-[#4545E9] dark:text-[#818cf8]">
                                  ₹{Number(request.amount || 0).toLocaleString('en-IN')}
                                </span>
                              </div>
                              {reqBackendId && docStatus === 'loading' && !displayDocName ? (
                                <div className="flex items-center gap-1 text-gray-500 font-medium text-xs">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>Checking document...</span>
                                </div>
                              ) : reqBackendId && docStatus === 'error' && !displayDocName ? (
                                <button
                                  type="button"
                                  onClick={() => handleOpenDocument(request)}
                                  className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold text-xs hover:underline cursor-pointer"
                                >
                                  <Receipt className="h-3 w-3 flex-shrink-0" />
                                  <span>Document Verification Blocked (Click to retry)</span>
                                </button>
                              ) : displayDocName ? (
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleOpenDocument({
                                        ...request,
                                        documents: validDoc ? backendDocs : (request as any).documents,
                                        receiptName: displayDocName,
                                      })
                                    }
                                    className="flex items-center gap-1 text-[#4545E9] dark:text-[#818cf8] cursor-pointer hover:underline hover:opacity-80"
                                    title="View Document"
                                  >
                                    {openingDocId === request.id ? (
                                      <Loader2 className="h-3 w-3 flex-shrink-0 animate-spin" />
                                    ) : (
                                      <Receipt className="h-3 w-3 flex-shrink-0" />
                                    )}
                                    <span className="truncate max-w-[160px]">{displayDocName}</span>
                                    <ExternalLink className="h-2.5 w-2.5 flex-shrink-0 opacity-70" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={downloadingDocId === request.id}
                                    onClick={() =>
                                      handleDownloadDocument({
                                        ...request,
                                        documents: validDoc ? backendDocs : (request as any).documents,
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
                                </div>
                              ) : (
                                <div className="flex items-center gap-1 text-gray-400 dark:text-gray-500 font-medium text-xs">
                                  <span className="text-rose-500 font-semibold">No Document Uploaded</span>
                                </div>
                              )}
                            </div>
                            <div className="text-sm min-w-0">
                              <div className="flex items-start gap-2 min-w-0">
                                <span className="text-[13px] font-bold text-black dark:text-white whitespace-nowrap shrink-0 leading-5">
                                  Reason:
                                </span>
                                <div className="text-slate-800 dark:text-slate-200 text-[13px] font-semibold line-clamp-2 min-w-0 break-words [overflow-wrap:anywhere] leading-5">
                                  {request.description}
                                </div>
                              </div>
                            </div>
                          </div>
                          {/* ONLY Approve and Reject actions exposed to HR */}
                          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap flex-shrink-0">
                            <Button
                              size="sm"
                              disabled={processingApprovalId === request.id}
                              onClick={() => handleHrApprove(request.id)}
                              className="w-28 px-4 h-9 gap-2 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-700 hover:to-emerald-700 text-white font-bold shadow-md hover:shadow-lg transition-all duration-200 flex items-center justify-center text-[12px] disabled:opacity-50 cursor-pointer"
                            >
                              <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                              <span className="whitespace-nowrap">
                                {processingApprovalId === request.id ? 'Approving...' : 'Approve'}
                              </span>
                            </Button>
                            <Button
                              size="sm"
                              disabled={processingApprovalId === request.id}
                              onClick={() => handleHrReject(request.id)}
                              className="w-28 px-4 h-9 gap-2 bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-700 hover:to-rose-700 text-white font-bold shadow-md hover:shadow-lg transition-all duration-200 flex items-center justify-center text-[12px] disabled:opacity-50 cursor-pointer"
                            >
                              <XCircle className="h-4 w-4 flex-shrink-0" />
                              <span className="whitespace-nowrap">
                                {processingApprovalId === request.id ? 'Rejecting...' : 'Reject'}
                              </span>
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <ExpenseApprovalHistoryPagination
                currentPage={safePendingPage}
                totalItems={pendingApprovalRequests.length}
                itemsPerPage={pendingItemsPerPage}
                onPageChange={setPendingCurrentPage}
                onItemsPerPageChange={handlePendingItemsPerPageChange}
                keyPrefix="hr-pending-requests"
              />
            </>
          )}

          {approvalSubTab === 'decisions' && (
            <div>
              <div className="flex flex-wrap items-center gap-4 mb-6">
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider">DURATION</label>
                  <div className="relative">
                    <select
                      value={decisionsDurationFilter}
                      onChange={(e) => setDecisionsDurationFilter(e.target.value)}
                      className="h-[42px] px-4 pr-10 bg-white dark:bg-slate-800 border-[1.5px] border-black rounded-[10px] text-[15px] font-bold text-black dark:text-white focus:outline-none appearance-none cursor-pointer min-w-[150px]"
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
                      value={decisionsStatusFilter}
                      onChange={(e) => setDecisionsStatusFilter(e.target.value)}
                      className="h-[42px] px-4 pr-10 bg-white dark:bg-slate-800 border-[1.5px] border-black rounded-[10px] text-[15px] font-bold text-black dark:text-white focus:outline-none appearance-none cursor-pointer min-w-[140px]"
                    >
                      <option value="All Status">All Status</option>
                      <option value="Approved">Approved</option>
                      <option value="Rejected">Rejected</option>
                    </select>
                    <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                  </div>
                </div>
              </div>

              {filteredRecentDecisionExpenses.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground border-2 border-dashed border-gray-200 dark:border-slate-800 rounded-xl">
                  <p className="font-semibold text-sm">
                    {recentDecisionExpenses.length === 0
                      ? 'No recent decisions found.'
                      : 'No decisions match the selected filters.'}
                  </p>
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {paginatedRecentDecisionExpenses.map((expense) => (
                      <div
                        key={expense.id}
                        className="border-[1.5px] border-black dark:border-slate-700 rounded-[14px] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-slate-900 shadow-sm min-w-0"
                      >
                        <div className="flex flex-col space-y-1.5 flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[16px] text-black dark:text-white">{expense.employee || 'Staff Member'}</span>
                            <span className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider">
                              {(expense as any).role || 'EMPLOYEE'}
                            </span>
                            <span className="font-bold text-[14px] text-black dark:text-white">
                              {getCategoryLabel(expense.category)}
                            </span>
                          </div>
                          <div className="text-[13px] font-bold text-black dark:text-white line-clamp-2 break-words [overflow-wrap:anywhere]">
                            {expense.date} • {expense.description}
                          </div>
                          <div className="text-[14px] font-bold text-[#4545E9] dark:text-[#818cf8]">
                            Amount: ₹{Number(expense.amount || 0).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="shrink-0 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenViewExpense(expense)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-gray-700 dark:text-gray-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            title="View Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Details</span>
                          </button>
                          {canViewExpenseDocuments(expense, effectiveUser) &&
                            Boolean(resolveBackendExpenseId(expense)) && (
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
                          {expense.status === 'Approved' ? (
                            <div className="flex items-center gap-1.5 bg-[#10b981] text-white px-4 py-1.5 rounded-full font-bold text-[13px]">
                              <CheckCircle2 className="w-4 h-4 stroke-[2.5]" />
                              <span>Approved</span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 bg-[#ef4444] text-white px-4 py-1.5 rounded-full font-bold text-[13px]">
                              <XCircle className="w-4 h-4 stroke-[2.5]" />
                              <span>Rejected</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <ExpenseApprovalHistoryPagination
                    currentPage={safeRecentDecisionsPage}
                    totalItems={filteredRecentDecisionExpenses.length}
                    itemsPerPage={recentDecisionsItemsPerPage}
                    onPageChange={setRecentDecisionsCurrentPage}
                    onItemsPerPageChange={handleRecentDecisionsItemsPerPageChange}
                    keyPrefix="hr-approval-history"
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* REUSED PROFESSIONAL ADD & EDIT EXPENSE MODAL */}
      <AddExpenseModal
        isOpen={isAddDialogOpen || !!editExpense}
        editExpense={editExpense}
        onClose={() => {
          setIsAddDialogOpen(false);
          setEditExpense(null);
        }}
        onExpenseCreated={(newExp) => {
          setAllExpenses((prev) => sortAndDedupeExpenses([newExp, ...prev]));
        }}
        onExpenseUpdated={(updatedExp) => {
          setAllExpenses((prev) =>
            prev.map((item) => (item.id === updatedExp.id ? { ...item, ...updatedExp } : item))
          );
        }}
      />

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
                <span className="font-bold text-black dark:text-white text-base text-right min-w-0">₹{Number(viewExpense.amount || 0).toLocaleString('en-IN')}</span>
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
                          {canViewExpenseDocuments(viewExpense, effectiveUser) && (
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
                  !isDummyExpenseDocumentName((viewExpense as any).receiptName, (viewExpense as any).invoiceNumber) ? (
                  <div className="flex flex-col items-end gap-1.5 min-w-0">
                    <div
                      className="flex items-center justify-end gap-1.5 min-w-0 text-[#4545E9] dark:text-[#818cf8] font-bold"
                      title={(viewExpense as any).receiptName}
                    >
                      <Receipt className="h-4 w-4 flex-shrink-0" />
                      <span className="truncate max-w-[200px]">{(viewExpense as any).receiptName}</span>
                    </div>
                    {canViewExpenseDocuments(viewExpense, effectiveUser) && (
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



      {/* DOCUMENT PREVIEW DIALOG (PDF & Image) */}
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
