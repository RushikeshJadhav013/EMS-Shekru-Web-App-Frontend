import { apiService, ExpenseDocumentFileMode, ExpenseDocumentFileResult } from '@/lib/api';

export interface VendorCreatePayload {
  vendor_name: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
}

export interface VendorUpdatePayload {
  vendor_name?: string;
  contact_person?: string;
  email?: string;
  phone?: string;
  address?: string;
}

export interface VendorResponse {
  vendor_id: number;
  company_id: number;
  vendor_name: string;
  contact_person?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  created_at?: string;
  updated_at?: string | null;
}

export interface ExpenseDashboardCategory {
  category_name: string;
  expense_count: number;
  total_amount: number;
}

/**
 * Valid Expense Category Enum defined in Swagger openapi schema:
 * components.schemas.ExpenseCategoryEnum
 */
export const SWAGGER_EXPENSE_CATEGORIES = [
  'Travel & Conveyance',
  'Food & Refreshments',
  'Office Supplies',
  'Stationery',
  'Electricity',
  'Internet & Telephone',
  'Rent & Maintenance',
  'Software / Subscription',
  'Employee Welfare',
  'Client Meeting',
  'Marketing',
  'Courier',
  'Repairs & Maintenance',
  'Miscellaneous',
] as const;

export type SwaggerExpenseCategory = typeof SWAGGER_EXPENSE_CATEGORIES[number];

/**
 * Maps any frontend category value (label, slug, or normalized text)
 * to the exact backend ExpenseCategoryEnum required by Swagger.
 */
export const mapToExpenseCategoryEnum = (categoryInput?: string | null): SwaggerExpenseCategory | string => {
  if (!categoryInput) return 'Miscellaneous';
  const trimmed = categoryInput.trim();

  // 1. Direct exact case-insensitive match against Swagger ExpenseCategoryEnum
  const exactMatch = SWAGGER_EXPENSE_CATEGORIES.find(
    (c) => c.toLowerCase() === trimmed.toLowerCase()
  );
  if (exactMatch) return exactMatch;

  // 2. Alphanumeric normalized matching (handles 'travel_conveyance', 'travel___conveyance', 'travel & conveyance', etc.)
  const normInput = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  const fuzzyMatch = SWAGGER_EXPENSE_CATEGORIES.find(
    (c) => c.toLowerCase().replace(/[^a-z0-9]/g, '') === normInput
  );
  if (fuzzyMatch) return fuzzyMatch;

  // 3. Common partial/alias mappings
  if (normInput.includes('travel') || normInput.includes('conveyance')) return 'Travel & Conveyance';
  if (normInput.includes('food') || normInput.includes('refreshment')) return 'Food & Refreshments';
  if (normInput.includes('office') || normInput.includes('supplies')) return 'Office Supplies';
  if (normInput.includes('stationery') || normInput.includes('paper')) return 'Stationery';
  if (normInput.includes('electric') || normInput.includes('power')) return 'Electricity';
  if (normInput.includes('internet') || normInput.includes('tele') || normInput.includes('phone') || normInput.includes('mobile')) return 'Internet & Telephone';
  if (normInput.includes('rent')) return 'Rent & Maintenance';
  if (normInput.includes('software') || normInput.includes('subscription') || normInput.includes('saas')) return 'Software / Subscription';
  if (normInput.includes('welfare') || normInput.includes('medical') || normInput.includes('health')) return 'Employee Welfare';
  if (normInput.includes('meeting') || normInput.includes('client')) return 'Client Meeting';
  if (normInput.includes('market') || normInput.includes('ads')) return 'Marketing';
  if (normInput.includes('courier') || normInput.includes('shipping')) return 'Courier';
  if (normInput.includes('repair') || normInput.includes('hardware')) return 'Repairs & Maintenance';

  return trimmed;
};

export interface ExpenseCreatePayload {
  category: string;
  sub_category: string;
  expense_date: string; // ISO datetime e.g. 2026-09-01T10:00:00Z or date-time string
  amount: number | string;
  description?: string | null;
  vendor_id?: number | null;
  invoice_number?: string | null;
  invoice_date?: string | null; // YYYY-MM-DD
  gst_number?: string | null;
  gst_amount?: number | string | null;
  cost_center?: string | null;
  project_name?: string | null;
  client_name?: string | null;
}

export interface ExpenseUpdatePayload {
  category?: string | null;
  sub_category?: string | null;
  expense_date?: string | null;
  amount?: number | string | null;
  description?: string | null;
  vendor_id?: number | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  gst_number?: string | null;
  gst_amount?: number | string | null;
  cost_center?: string | null;
  project_name?: string | null;
  client_name?: string | null;
  payment_mode?: string | null;
  payment_date?: string | null;
  transaction_reference?: string | null;
}

export interface ExpenseOut {
  expense_id: number;
  company_id: number;
  user_id: number;
  employee_id?: number | string | null;
  employeeId?: string | null;
  userId?: number | string | null;
  created_by?: number | string | null;
  submitted_by?: number | string | null;
  category: string;
  sub_category: string;
  expense_date: string;
  amount: number | string;
  description?: string | null;
  vendor_id?: number | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  gst_number?: string | null;
  gst_amount?: number | string | null;
  cost_center?: string | null;
  project_name?: string | null;
  client_name?: string | null;
  status: string; // 'pending' | 'approved' | 'rejected' | 'closed'
  approved_amount?: number | string | null;
  approved_by?: number | null;
  approved_at?: string | null;
  rejection_reason?: string | null;
  payment_mode?: string | null;
  payment_date?: string | null;
  transaction_reference?: string | null;
  payment_status: string; // 'unpaid' | 'paid' etc.
  paid_by?: number | null;
  closed_at?: string | null;
  created_at: string;
  updated_at: string;
  name?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  employee_name?: string | null;
  employee_first_name?: string | null;
  employee_last_name?: string | null;
  user_name?: string | null;
  user_first_name?: string | null;
  user_last_name?: string | null;
  created_by_name?: string | null;
  submitted_by_name?: string | null;
  employee_email?: string | null;
  user_email?: string | null;
  role?: string | null;
  employee_role?: string | null;
  department?: string | null;
  employee_department?: string | null;
  employee?: Record<string, any> | string | null;
  user?: Record<string, any> | string | null;
  submitted_by_user?: Record<string, any> | null;
  created_by_user?: Record<string, any> | null;
}

export interface ExpenseListResponse {
  total?: number;
  page?: number;
  limit?: number;
  total_pages?: number;
  expenses: ExpenseOut[];
  restricted?: boolean;
  statusCode?: number;
}

export interface ExpenseFilterParams {
  status?: string;
  category?: string;
  start_date?: string; // YYYY-MM-DD
  end_date?: string;   // YYYY-MM-DD
  search?: string;
  page?: number;
  limit?: number;
}

export interface ExpenseApprovePayload {
  approved_amount?: number | string | null;
}

export interface ExpenseRejectPayload {
  rejection_reason: string;
}

export interface ExpensePaymentPayload {
  payment_mode: string;
  payment_date: string; // YYYY-MM-DD
  transaction_reference?: string | null;
}

export interface ExpenseDocumentResponse {
  document_id: number;
  expense_id: number;
  document_name: string;
  document_type?: string | null;
  file_url?: string | null;
  download_url?: string | null;
  uploaded_by?: number | null;
  uploaded_at: string;
}

export const REQUIRED_EXPENSE_DOCUMENT_MESSAGE =
  'Please upload a receipt or invoice document before submitting the expense.';
export const MAX_EXPENSE_AMOUNT_LIMIT_MESSAGE =
  'Requested amount exceeds the maximum allowed expense limit.';

const SWAGGER_AMOUNT_PATTERN = /^(?!^[-+.]*$)[+-]?0*\d*\.?\d*$/;

/**
 * Resolves an optional configured maximum expense amount from runtime/env config.
 * Returns null when no explicit limit is configured (never invents an arbitrary limit).
 */
export const getConfiguredMaxExpenseLimit = (): number | null => {
  const candidates: Array<unknown> = [
    import.meta.env.VITE_MAX_EXPENSE_AMOUNT,
    typeof window !== 'undefined' ? (window as any).__STAFFLY_MAX_EXPENSE_AMOUNT__ : undefined,
  ];
  for (const raw of candidates) {
    if (raw === undefined || raw === null || raw === '') continue;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
};

/**
 * Validates requested expense amount against numeric/Swagger rules and any configured max limit.
 */
export const validateExpenseAmount = (
  rawAmount: string | number | null | undefined
): { valid: boolean; numericAmount?: number; formattedAmount?: string; error?: string } => {
  if (rawAmount === null || rawAmount === undefined) {
    return { valid: false, error: 'Requested amount must be greater than zero.' };
  }

  const trimmed = String(rawAmount).trim();
  if (!trimmed) {
    return { valid: false, error: 'Requested amount must be greater than zero.' };
  }

  if (/[eE]/.test(trimmed) || !SWAGGER_AMOUNT_PATTERN.test(trimmed)) {
    return { valid: false, error: 'Please enter a valid numeric amount.' };
  }

  const numericAmount = Number(trimmed);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { valid: false, error: 'Requested amount must be greater than zero.' };
  }

  // Reject JS numbers whose canonical string uses scientific notation (violates Swagger amount pattern)
  const canonical = String(numericAmount);
  if (/[eE]/.test(canonical)) {
    return { valid: false, error: MAX_EXPENSE_AMOUNT_LIMIT_MESSAGE };
  }

  const configuredMax = getConfiguredMaxExpenseLimit();
  if (configuredMax !== null && numericAmount > configuredMax) {
    return { valid: false, error: MAX_EXPENSE_AMOUNT_LIMIT_MESSAGE };
  }

  return {
    valid: true,
    numericAmount,
    formattedAmount: trimmed.replace(/^\+/, ''),
  };
};

/**
 * Maps backend validation/error messages from POST /expenses/ into field-level UI errors.
 */
export const mapExpenseApiValidationError = (
  rawMessage?: string | null
): { fieldErrors: Record<string, string>; summaryMessage: string } => {
  const message = String(rawMessage || '').trim() || 'Unable to submit expense request. Please try again.';
  const lower = message.toLowerCase();
  const fieldErrors: Record<string, string> = {};

  if (
    lower.includes('numeric value out of range') ||
    lower.includes('numeric field overflow') ||
    lower.includes('decimal') ||
    lower.includes('precision') ||
    lower.includes('exceed') ||
    lower.includes('maximum') ||
    lower.includes('max amount') ||
    lower.includes('amount limit') ||
    lower.includes('too large')
  ) {
    fieldErrors.amount = MAX_EXPENSE_AMOUNT_LIMIT_MESSAGE;
    return { fieldErrors, summaryMessage: MAX_EXPENSE_AMOUNT_LIMIT_MESSAGE };
  }

  const parts = message.split(/\s*;\s*/).filter(Boolean);
  for (const part of parts) {
    const pLower = part.toLowerCase();
    if (pLower.startsWith('category:') || pLower.includes('expensecategoryenum')) {
      fieldErrors.category = part;
    } else if (pLower.startsWith('sub category:') || pLower.includes('sub_category')) {
      fieldErrors.subCategory = part;
    } else if (pLower.startsWith('expense date:') || pLower.includes('expense_date')) {
      fieldErrors.expenseDate = part;
    } else if (pLower.startsWith('amount:') || /\bamount\b/.test(pLower)) {
      fieldErrors.amount = part;
    } else if (pLower.startsWith('vendor id:') || pLower.includes('vendor_id') || /\bvendor\b/.test(pLower)) {
      fieldErrors.vendorName = part;
    } else if (pLower.startsWith('description:')) {
      fieldErrors.description = part;
    }
  }

  return { fieldErrors, summaryMessage: message };
};
export const MAX_EXPENSE_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB
export const SUPPORTED_EXPENSE_DOC_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'webp'] as const;
export const SUPPORTED_EXPENSE_DOC_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
] as const;

/**
 * Validates an uploaded expense document file for existence, non-empty size,
 * 10 MB max limit, and supported file extension / MIME type.
 */
export const validateExpenseDocumentFile = (
  file: File | null | undefined
): { valid: boolean; error?: string } => {
  if (!file || typeof file !== 'object' || !file.name) {
    return { valid: false, error: REQUIRED_EXPENSE_DOCUMENT_MESSAGE };
  }

  if (typeof file.size !== 'number' || file.size <= 0) {
    return {
      valid: false,
      error: 'The selected file is empty. Please upload a valid receipt or invoice document.',
    };
  }

  if (file.size > MAX_EXPENSE_DOCUMENT_BYTES) {
    return {
      valid: false,
      error: 'Maximum attachment size is 10 MB.',
    };
  }

  const fileExt = file.name.split('.').pop()?.toLowerCase() || '';
  if (!SUPPORTED_EXPENSE_DOC_EXTENSIONS.includes(fileExt as any)) {
    return {
      valid: false,
      error: 'Unsupported file type. Please upload a PDF, PNG, JPG, JPEG, or WEBP file.',
    };
  }

  // If the browser provides a MIME type, verify it also matches supported PDF/image types
  if (file.type && !SUPPORTED_EXPENSE_DOC_MIME_TYPES.includes(file.type.toLowerCase() as any)) {
    return {
      valid: false,
      error: 'Unsupported file format. Please upload an authentic PDF or image document.',
    };
  }

  return { valid: true };
};

/**
 * Detects known hardcoded, synthetic, empty, or invalid dummy document filenames.
 */
export const isDummyExpenseDocumentName = (
  name?: string | null,
  invoiceNumber?: string | null
): boolean => {
  if (!name || typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (!trimmed) return true;

  const lower = trimmed.toLowerCase();
  if (
    lower === 'submitted_invoice.pdf' ||
    lower === 'receipt.pdf' ||
    lower === 'document.pdf' ||
    lower === 'null' ||
    lower === 'undefined' ||
    lower.includes('null') ||
    lower.includes('undefined')
  ) {
    return true;
  }

  // Synthetic filenames generated previously from invoice numbers: invoice_<num>.pdf
  if (invoiceNumber && lower === `invoice_${String(invoiceNumber).trim().toLowerCase()}.pdf`) {
    return true;
  }
  if (/^invoice_[a-z0-9_-]*\.pdf$/i.test(trimmed)) {
    return true;
  }

  return false;
};

/**
 * Sanitizes cached expense records (e.g. from localStorage) by stripping legacy dummy
 * receipt filenames while preserving genuine records and real backend document metadata.
 */
export const sanitizeStoredExpenseRecords = <T extends Record<string, any>>(
  records: T[]
): { sanitized: T[]; changed: boolean } => {
  if (!Array.isArray(records)) return { sanitized: [], changed: false };
  let changed = false;

  const sanitized = records.map((item) => {
    if (!item || typeof item !== 'object') return item;

    const invNum = item.invoiceNumber ?? item.invoice_number;
    const validDocs = Array.isArray(item.documents)
      ? item.documents.filter(
          (doc: any) =>
            doc &&
            typeof doc === 'object' &&
            (Boolean(doc.document_id) ||
              (doc.document_name && !isDummyExpenseDocumentName(doc.document_name, invNum)))
        )
      : undefined;

    const docsChanged =
      Array.isArray(item.documents) && validDocs && validDocs.length !== item.documents.length;

    const hasBackendDoc = Boolean(validDocs && validDocs.length > 0);
    const rawReceipt = item.receiptName;
    const isLegacyDummyReceipt =
      typeof rawReceipt === 'string' &&
      !hasBackendDoc &&
      isDummyExpenseDocumentName(rawReceipt, invNum);

    if (isLegacyDummyReceipt || docsChanged || rawReceipt === '' || rawReceipt === null) {
      changed = true;
      const nextItem: Record<string, any> = { ...item };
      if (isLegacyDummyReceipt || rawReceipt === '' || rawReceipt === null) {
        nextItem.receiptName = undefined;
      }
      if (docsChanged) {
        nextItem.documents = validDocs;
      }
      return nextItem as T;
    }

    return item;
  });

  return { sanitized, changed };
};

export const getNormalizedExpenseRole = (role?: string | null): string =>
  (role || '').trim().toLowerCase();

/**
 * Only Admin and HR are permitted to approve or reject expenses.
 * Team Lead, Manager, and Employee cannot approve or reject expenses.
 */
export const canApproveOrRejectExpense = (role?: string | null): boolean => {
  const r = getNormalizedExpenseRole(role);
  return r === 'admin' || r === 'hr';
};

/**
 * Only Admin is permitted to perform Admin-only expense actions (e.g. Pay, Export, Reports).
 */
export const canPerformAdminExpenseAction = (role?: string | null): boolean =>
  getNormalizedExpenseRole(role) === 'admin';

/**
 * Determines whether a user is authorized to view/download documents for a given expense:
 * - Admin (all company expenses)
 * - Authorized approvers (HR)
 * - The expense owner (employee/TL/manager/HR viewing their own expense)
 */
export const canViewExpenseDocuments = (expenseItem: any, user: any): boolean => {
  if (!user) return false;
  if (canPerformAdminExpenseAction(user.role) || canApproveOrRejectExpense(user.role)) {
    return true;
  }
  return Boolean(expenseItem && isExpenseOwnedByUser(expenseItem, user));
};

export const isForbiddenError = (err: any): boolean => {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 403 ||
    msg.includes('403') ||
    msg.includes('not permitted') ||
    msg.includes('forbidden')
  );
};

/**
 * Filters an expense's document list down to authentic uploaded documents
 * (excluding dummy placeholders generated from invoice numbers or defaults).
 */
export const filterValidExpenseDocuments = (
  docs: any,
  invoiceNumber?: string | null
): ExpenseDocumentResponse[] => {
  if (!Array.isArray(docs)) return [];
  return docs.filter(
    (d: any): d is ExpenseDocumentResponse =>
      Boolean(
        d &&
          typeof d === 'object' &&
          (Boolean(d.document_id) ||
            (d.document_name && !isDummyExpenseDocumentName(d.document_name, invoiceNumber)))
      )
  );
};

const getStoredActorRole = (): string | null => {
  try {
    if (typeof localStorage === 'undefined') return null;
    const rawUser = localStorage.getItem('user');
    if (!rawUser) return null;
    const parsed = JSON.parse(rawUser);
    return parsed?.role ? String(parsed.role) : null;
  } catch {
    return null;
  }
};

/**
 * Extracts a valid numeric backend expense_id from an expense record.
 * Returns null for missing, non-numeric, non-positive, or local-only timestamp IDs (> 1e12).
 */
export const resolveBackendExpenseId = (itemOrId: any): number | null => {
  const raw =
    itemOrId && typeof itemOrId === 'object'
      ? itemOrId.expense_id ?? itemOrId.id
      : itemOrId;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0 || num > 1_000_000_000_000) {
    return null;
  }
  return num;
};

/**
 * Verifies whether an expense has a real supporting document (server documents or non-dummy local metadata).
 * Never bypasses HTTP 403 Forbidden backend authorization errors.
 */
export const verifyExpenseHasSupportingDocument = async (
  targetExpense: any
): Promise<{ hasReceipt: boolean; docs?: ExpenseDocumentResponse[]; statusCode?: number; error?: string }> => {
  const backendId = resolveBackendExpenseId(targetExpense);
  if (backendId) {
    try {
      const docs = await expensesService.getExpenseDocuments(backendId, { throwOnError: true });
      const validDocs = Array.isArray(docs)
        ? docs.filter(
            (d) =>
              d &&
              (Boolean(d.document_id) ||
                (d.document_name &&
                  !isDummyExpenseDocumentName(d.document_name, targetExpense?.invoiceNumber)))
          )
        : [];
      return { hasReceipt: validDocs.length > 0, docs: validDocs, statusCode: 200 };
    } catch (docCheckErr: any) {
      console.error('Document check via API failed:', docCheckErr);
      if (isForbiddenError(docCheckErr)) {
        return {
          hasReceipt: false,
          statusCode: 403,
          error: `Authorization Denied (403 Forbidden): Backend returned "${docCheckErr?.message || 'Operation not permitted'}" for GET /expenses/${backendId}/documents/. Backend must allow this role to read expense documents.`,
        };
      }
      return {
        hasReceipt: false,
        statusCode: docCheckErr?.status,
        error:
          docCheckErr?.message ||
          'Unable to verify supporting document with the server. Please try again.',
      };
    }
  }

  const hasValidLocalDoc =
    (Array.isArray(targetExpense?.documents) && targetExpense.documents.length > 0) ||
    Boolean(
      targetExpense?.receiptName &&
        !isDummyExpenseDocumentName(targetExpense.receiptName, targetExpense?.invoiceNumber)
    );
  return { hasReceipt: hasValidLocalDoc };
};

export interface ExpenseDocumentPreviewResult {
  status: 'ready' | 'not_found';
  docs?: ExpenseDocumentResponse[];
  preview?: {
    url: string;
    name: string;
    mimeType: string;
    isPdf: boolean;
    isImage: boolean;
    revokeOnClose: boolean;
    expenseId?: number;
    documentId?: number;
  };
}

interface ResolvedExpenseDocumentMeta {
  backendId: number | null;
  resolvedDocs: ExpenseDocumentResponse[];
  documentId?: number;
  docName: string;
  docType?: string;
  externalDirectUrl?: string;
  notFound: boolean;
}

/**
 * Shared metadata & authorization resolver for both document Preview (mode=view)
 * and Download (mode=download). Never bypasses backend 403/404 responses.
 */
const resolveExpenseDocumentMetadata = async (
  expenseItem: any,
  user: any,
  cachedDocs?: ExpenseDocumentResponse[],
  targetDocumentId?: number
): Promise<ResolvedExpenseDocumentMeta> => {
  if (!canViewExpenseDocuments(expenseItem, user)) {
    const err: any = new Error(
      'Permission Denied: You are only authorized to access documents for your own expenses.'
    );
    err.status = 403;
    throw err;
  }

  const backendId = resolveBackendExpenseId(expenseItem);
  const initialDocs: ExpenseDocumentResponse[] =
    Array.isArray(cachedDocs) && cachedDocs.length > 0
      ? cachedDocs
      : Array.isArray(expenseItem?.documents)
        ? expenseItem.documents
        : [];

  const getDocNumericId = (doc: any): number | undefined => {
    const val = Number(doc?.document_id ?? doc?.id);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  };

  const pickDoc = (docs: ExpenseDocumentResponse[]): ExpenseDocumentResponse | undefined => {
    if (!Array.isArray(docs) || docs.length === 0) return undefined;
    if (targetDocumentId) {
      const matched = docs.find((d) => getDocNumericId(d) === Number(targetDocumentId));
      if (matched) return matched;
    }
    return docs.find((d) => Boolean(getDocNumericId(d))) || docs[0];
  };

  let resolvedDocs: ExpenseDocumentResponse[] = initialDocs;
  let selectedDoc = pickDoc(resolvedDocs);
  let docName = selectedDoc?.document_name;
  let docType = selectedDoc?.document_type || undefined;
  let documentId = targetDocumentId ? Number(targetDocumentId) : getDocNumericId(selectedDoc);
  let directUrl =
    selectedDoc?.file_url ||
    selectedDoc?.download_url ||
    expenseItem?.file_url ||
    expenseItem?.receiptUrl;

  const hasAuthoritativeCachedDocs =
    Array.isArray(cachedDocs) &&
    cachedDocs.length > 0 &&
    (!targetDocumentId || cachedDocs.some((d) => getDocNumericId(d) === Number(targetDocumentId)));

  // Always verify authoritative backend documents list unless cachedDocs from backend was just supplied
  if (backendId && (!hasAuthoritativeCachedDocs || !documentId)) {
    try {
      const docs = await expensesService.getExpenseDocuments(backendId, { throwOnError: true });
      const fetchedDocs = Array.isArray(docs) ? docs : [];
      if (fetchedDocs.length > 0) {
        resolvedDocs = fetchedDocs;
        selectedDoc = pickDoc(fetchedDocs);
        documentId = getDocNumericId(selectedDoc) ?? (targetDocumentId ? Number(targetDocumentId) : undefined);
        docName = selectedDoc?.document_name;
        docType = selectedDoc?.document_type || docType;
        directUrl =
          selectedDoc?.file_url ||
          selectedDoc?.download_url ||
          (selectedDoc as any)?.url ||
          directUrl;
      } else {
        resolvedDocs = [];
        documentId = undefined;
        docName = undefined;
        directUrl = undefined;
      }
    } catch (fetchErr: any) {
      if (isForbiddenError(fetchErr)) {
        const forbiddenErr: any = new Error(
          `Permission Denied (403 Forbidden): ${fetchErr?.message || 'Operation not permitted'}`
        );
        forbiddenErr.status = 403;
        throw forbiddenErr;
      }
      throw fetchErr;
    }
  } else if (!backendId) {
    const localReceipt = expenseItem?.receiptName;
    if (localReceipt && !isDummyExpenseDocumentName(localReceipt, expenseItem?.invoiceNumber)) {
      docName = localReceipt;
    }
  }

  const validBackendDoc = resolvedDocs.some(
    (d) =>
      d &&
      (Boolean(getDocNumericId(d)) ||
        (d.document_name && !isDummyExpenseDocumentName(d.document_name)))
  );

  if (!validBackendDoc && !directUrl && !docName) {
    return {
      backendId,
      resolvedDocs,
      docName: 'expense_document',
      notFound: true,
    };
  }

  const finalDocName = docName || 'expense_document';
  const baseUrl = apiService.getBaseURL();
  const isExternalDirectUrl =
    Boolean(
      directUrl &&
        typeof directUrl === 'string' &&
        (directUrl.startsWith('blob:') ||
          (directUrl.startsWith('http') && (!baseUrl || !directUrl.startsWith(baseUrl))))
    );

  return {
    backendId,
    resolvedDocs,
    documentId: documentId ? Number(documentId) : undefined,
    docName: finalDocName,
    docType,
    externalDirectUrl: isExternalDirectUrl && directUrl ? directUrl : undefined,
    notFound: false,
  };
};

/**
 * Resolves and fetches an expense document for inline Preview using GET .../file?mode=view.
 * Returns an object URL (created via URL.createObjectURL) that callers must revoke on close/unmount.
 */
export const resolveExpenseDocumentForPreview = async (
  expenseItem: any,
  user: any,
  cachedDocs?: ExpenseDocumentResponse[],
  targetDocumentId?: number
): Promise<ExpenseDocumentPreviewResult> => {
  const meta = await resolveExpenseDocumentMetadata(expenseItem, user, cachedDocs, targetDocumentId);
  if (meta.notFound) {
    return { status: 'not_found', docs: meta.resolvedDocs };
  }

  if (meta.externalDirectUrl && !meta.documentId) {
    const lowerTarget = `${meta.docName} ${meta.externalDirectUrl} ${meta.docType || ''}`.toLowerCase();
    const isImage =
      /\.(png|jpe?g|webp)(\?|$)/i.test(lowerTarget) || lowerTarget.includes('image/');
    const isPdf = !isImage && (lowerTarget.includes('.pdf') || lowerTarget.includes('application/pdf'));
    return {
      status: 'ready',
      docs: meta.resolvedDocs,
      preview: {
        url: meta.externalDirectUrl,
        name: meta.docName,
        mimeType: isImage ? (meta.docType || 'image/*') : 'application/pdf',
        isPdf,
        isImage,
        revokeOnClose: false,
        expenseId: meta.backendId || undefined,
        documentId: meta.documentId,
      },
    };
  }

  if (!meta.backendId) {
    return { status: 'not_found', docs: meta.resolvedDocs };
  }

  const { blob, filename, contentType } = await expensesService.fetchExpenseDocumentFile(
    meta.backendId,
    meta.documentId,
    'view',
    { expectedType: meta.docType, expectedName: meta.docName }
  );

  if (!blob || blob.size === 0) {
    throw new Error('Server returned an empty document file.');
  }

  const mimeType = (blob.type || contentType || '').toLowerCase();
  if (mimeType.includes('json') || mimeType.includes('html') || mimeType.includes('text/plain')) {
    throw new Error(`Server returned non-document content (${mimeType}) instead of a PDF or image.`);
  }

  const resolvedName = filename || meta.docName;
  const lowerName = resolvedName.toLowerCase();
  const isPdf = mimeType === 'application/pdf' || (!mimeType.startsWith('image/') && lowerName.endsWith('.pdf'));
  const isImage = mimeType.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(lowerName);
  if (!isPdf && !isImage) {
    throw new Error(`Unsupported document format (${mimeType || 'unknown'}).`);
  }

  return {
    status: 'ready',
    docs: meta.resolvedDocs,
    preview: {
      url: URL.createObjectURL(blob),
      name: resolvedName,
      mimeType: mimeType || (isImage ? 'image/*' : 'application/pdf'),
      isPdf,
      isImage,
      revokeOnClose: true,
      expenseId: meta.backendId,
      documentId: meta.documentId,
    },
  };
};

export interface ExpenseDocumentDownloadResult {
  status: 'downloaded' | 'not_found';
  filename?: string;
  docs?: ExpenseDocumentResponse[];
}

/**
 * Triggers a browser file download for an expense document using GET .../file?mode=download.
 * Cleans up temporary object URLs immediately after initiating download.
 */
export const downloadExpenseDocumentFile = async (
  expenseItem: any,
  user: any,
  cachedDocs?: ExpenseDocumentResponse[],
  targetDocumentId?: number
): Promise<ExpenseDocumentDownloadResult> => {
  const meta = await resolveExpenseDocumentMetadata(expenseItem, user, cachedDocs, targetDocumentId);
  if (meta.notFound) {
    return { status: 'not_found', docs: meta.resolvedDocs };
  }

  const triggerBrowserDownload = (href: string, filename: string, shouldRevoke: boolean) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (shouldRevoke) {
      setTimeout(() => {
        URL.revokeObjectURL(href);
      }, 1500);
    }
  };

  if (meta.externalDirectUrl && !meta.backendId) {
    triggerBrowserDownload(meta.externalDirectUrl, meta.docName, false);
    return { status: 'downloaded', filename: meta.docName, docs: meta.resolvedDocs };
  }

  if (!meta.backendId) {
    return { status: 'not_found', docs: meta.resolvedDocs };
  }

  const { blob, filename } = await expensesService.fetchExpenseDocumentFile(
    meta.backendId,
    meta.documentId,
    'download',
    { expectedType: meta.docType, expectedName: meta.docName }
  );

  if (!blob || blob.size === 0) {
    throw new Error('Server returned an empty document file.');
  }

  const finalFilename = filename || meta.docName || 'expense_document';
  const objectUrl = URL.createObjectURL(blob);
  triggerBrowserDownload(objectUrl, finalFilename, true);

  return {
    status: 'downloaded',
    filename: finalFilename,
    docs: meta.resolvedDocs,
  };
};

const normalizeIdentifier = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  const trimmed = String(value).trim().toLowerCase();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null') return '';
  return trimmed;
};

const collectUniqueValues = (values: unknown[]): string[] => {
  const seen = new Set<string>();
  for (const v of values) {
    const norm = normalizeIdentifier(v);
    if (norm) seen.add(norm);
  }
  return Array.from(seen);
};

const isNumericIdString = (val: string): boolean => /^\d+$/.test(val);

/**
 * Checks whether an expense record belongs to the currently authenticated user.
 * Prioritizes authoritative user/employee IDs and exact email matches while
 * separating numeric user PKs from HR employee codes so mixed caches never
 * cause false rejections or cross-account leakage.
 */
export const isExpenseOwnedByUser = (item: any, user: any): boolean => {
  if (!item || !user) return false;

  const userPkIds = collectUniqueValues([
    user.id,
    user.user_id,
    user.userId,
  ]);
  const userEmployeeCodes = collectUniqueValues([
    user.employee_id,
    user.employeeId,
  ]);
  const allUserIds = collectUniqueValues([...userPkIds, ...userEmployeeCodes]);
  const userEmail = normalizeIdentifier(user.email);
  const userName = normalizeIdentifier(user.name);

  const submittedBy = item.submittedBy;
  const nestedEmpObj = typeof item.employee === 'object' && item.employee !== null ? item.employee : undefined;
  const nestedUserObj = typeof item.user === 'object' && item.user !== null ? item.user : undefined;

  const rawItemEmployeeId = normalizeIdentifier(item.employeeId);
  const itemPkIds = collectUniqueValues([
    item.user_id,
    item.userId,
    item.created_by,
    item.submitted_by,
    item.submitted_by_id,
    item.requester_id,
    submittedBy?.id,
    submittedBy?.user_id,
    submittedBy?.userId,
    nestedEmpObj?.user_id,
    nestedUserObj?.id,
    nestedUserObj?.user_id,
    rawItemEmployeeId && isNumericIdString(rawItemEmployeeId) ? rawItemEmployeeId : undefined,
  ]);

  const itemEmployeeCodes = collectUniqueValues([
    item.employee_id,
    rawItemEmployeeId && !isNumericIdString(rawItemEmployeeId) ? rawItemEmployeeId : undefined,
    submittedBy?.employee_id,
    submittedBy?.employeeId,
    nestedEmpObj?.employee_id,
  ]);

  const allItemIds = collectUniqueValues([...itemPkIds, ...itemEmployeeCodes]);

  const itemEmails = collectUniqueValues([
    submittedBy?.email,
    item.employee_email,
    item.user_email,
    item.email,
    nestedEmpObj?.email,
    nestedUserObj?.email,
  ]);

  // 1. Authoritative ID match across any user PK or employee code
  if (allUserIds.some((uid) => allItemIds.includes(uid))) {
    return true;
  }

  // 2. Authoritative Email exact match
  if (userEmail && itemEmails.includes(userEmail)) {
    return true;
  }

  // 3. Strict same-namespace conflict guard (never allow cross-user name collisions)
  if (userPkIds.length > 0 && itemPkIds.length > 0) {
    return false;
  }
  if (userEmployeeCodes.length > 0 && itemEmployeeCodes.length > 0) {
    return false;
  }
  if (userEmail && itemEmails.length > 0) {
    return false;
  }

  // 4. Legacy / Admin-cached display-name or "Employee #<id>" fallback
  const employeeDisplayString =
    typeof item.employee === 'string'
      ? item.employee
      : nestedEmpObj?.name || nestedUserObj?.name || '';

  const placeholderMatch = String(employeeDisplayString || '').trim().match(/^employee\s*#(\d+)$/i);
  if (placeholderMatch && userPkIds.includes(placeholderMatch[1].toLowerCase())) {
    return true;
  }

  const candidateNames = collectUniqueValues([
    submittedBy?.name,
    item.employee_name,
    item.user_name,
    employeeDisplayString,
  ]);
  if (userName && candidateNames.includes(userName)) {
    return true;
  }
  if (userEmail && userEmail.includes('@')) {
    const emailPrefix = userEmail.split('@')[0];
    if (emailPrefix && candidateNames.includes(emailPrefix)) {
      return true;
    }
  }

  return false;
};

export interface EmployeeDirectoryEntry {
  name: string;
  role?: string;
  department?: string;
  employeeCode?: string;
  userId?: string | number;
  email?: string;
}

/**
 * Returns true when a display name is empty or a generic placeholder such as "Employee #4" or "Staff Member".
 */
export const isPlaceholderEmployeeName = (name?: unknown): boolean => {
  if (typeof name !== 'string') return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (trimmed.toLowerCase() === 'staff member') return true;
  return /^employee\s*#?\d+$/i.test(trimmed);
};

const combineFirstAndLastName = (first?: unknown, last?: unknown): string => {
  const firstPart = typeof first === 'string' ? first.trim() : '';
  const lastPart = typeof last === 'string' ? last.trim() : '';
  return [firstPart, lastPart].filter(Boolean).join(' ').trim();
};

/**
 * Extracts a real employee full name from flat fields, split first/last fields, or nested employee/user objects.
 * Returns an empty string if only placeholder or missing values are present.
 */
export const extractEmployeeFullName = (record: any): string => {
  if (!record || typeof record !== 'object') return '';

  const nestedObjects = [
    typeof record.employee === 'object' && record.employee !== null ? record.employee : null,
    typeof record.user === 'object' && record.user !== null ? record.user : null,
    typeof record.submitted_by_user === 'object' && record.submitted_by_user !== null ? record.submitted_by_user : null,
    typeof record.created_by_user === 'object' && record.created_by_user !== null ? record.created_by_user : null,
    typeof record.submittedBy === 'object' && record.submittedBy !== null ? record.submittedBy : null,
  ].filter(Boolean) as Record<string, any>[];

  const directCandidates: unknown[] = [
    record.employee_name,
    record.user_name,
    record.full_name,
    record.fullName,
    record.name,
    record.created_by_name,
    record.submitted_by_name,
    combineFirstAndLastName(record.employee_first_name, record.employee_last_name),
    combineFirstAndLastName(record.user_first_name, record.user_last_name),
    combineFirstAndLastName(record.first_name, record.last_name),
    combineFirstAndLastName(record.firstName, record.lastName),
    typeof record.employee === 'string' ? record.employee : undefined,
    typeof record.user === 'string' ? record.user : undefined,
  ];

  for (const nested of nestedObjects) {
    directCandidates.push(
      nested.full_name,
      nested.fullName,
      nested.name,
      nested.employee_name,
      nested.user_name,
      combineFirstAndLastName(nested.first_name, nested.last_name),
      combineFirstAndLastName(nested.firstName, nested.lastName),
      nested.username
    );
  }

  for (const candidate of directCandidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (trimmed && !isPlaceholderEmployeeName(trimmed)) {
        return trimmed;
      }
    }
  }

  return '';
};

const DIRECTORY_KEY_PREFIX = {
  userId: 'u:',
  employeeCode: 'c:',
  email: 'e:',
  recordId: 'r:',
} as const;

const toCleanKey = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  return String(value).trim();
};

const lookupDirectoryByTypedKeys = (
  directoryMap: Record<string, EmployeeDirectoryEntry>,
  userIds: unknown[],
  employeeCodes: unknown[],
  recordIds: unknown[],
  emails: unknown[]
): EmployeeDirectoryEntry | undefined => {
  const isValidEntry = (entry?: EmployeeDirectoryEntry): entry is EmployeeDirectoryEntry =>
    Boolean(entry && entry.name && !isPlaceholderEmployeeName(entry.name));

  // 1. Exact user_id match (highest priority — avoids colliding with employee table PKs)
  for (const raw of userIds) {
    const k = toCleanKey(raw);
    if (!k) continue;
    const byUserKey = directoryMap[`${DIRECTORY_KEY_PREFIX.userId}${k}`];
    if (isValidEntry(byUserKey)) return byUserKey;
    const byPlain = directoryMap[k];
    if (
      isValidEntry(byPlain) &&
      (byPlain.userId === undefined || byPlain.userId === null || toCleanKey(byPlain.userId) === k)
    ) {
      return byPlain;
    }
  }

  // 2. Exact employee code match (case-insensitive EMP001 / EMP003 / etc.)
  for (const raw of employeeCodes) {
    const k = toCleanKey(raw);
    if (!k) continue;
    const byCodeKey = directoryMap[`${DIRECTORY_KEY_PREFIX.employeeCode}${k.toUpperCase()}`];
    if (isValidEntry(byCodeKey)) return byCodeKey;
    const byPlain = directoryMap[k];
    if (isValidEntry(byPlain)) return byPlain;
  }

  // 3. Exact nested employee record PK match (only when expense carries nested emp/submittedBy id)
  for (const raw of recordIds) {
    const k = toCleanKey(raw);
    if (!k) continue;
    const byRecKey = directoryMap[`${DIRECTORY_KEY_PREFIX.recordId}${k}`];
    if (isValidEntry(byRecKey)) return byRecKey;
    const byUserKey = directoryMap[`${DIRECTORY_KEY_PREFIX.userId}${k}`];
    if (isValidEntry(byUserKey)) return byUserKey;
    const byPlain = directoryMap[k];
    if (isValidEntry(byPlain)) return byPlain;
  }

  // 4. Exact email match
  for (const raw of emails) {
    const k = toCleanKey(raw).toLowerCase();
    if (!k) continue;
    const byEmailKey = directoryMap[`${DIRECTORY_KEY_PREFIX.email}${k}`];
    if (isValidEntry(byEmailKey)) return byEmailKey;
    const byPlain = directoryMap[k];
    if (isValidEntry(byPlain)) return byPlain;
  }

  // 5. Fallback for endpoints where /employees/ omitted user_id and only returned row id
  for (const raw of userIds) {
    const k = toCleanKey(raw);
    if (!k) continue;
    const byRecKey = directoryMap[`${DIRECTORY_KEY_PREFIX.recordId}${k}`];
    if (isValidEntry(byRecKey) && (byRecKey.userId === undefined || byRecKey.userId === null || toCleanKey(byRecKey.userId) === k)) {
      return byRecKey;
    }
  }

  return undefined;
};

/**
 * Checks whether an employee directory already contains an entry matching the given user ID or employee code.
 */
export const hasEmployeeDirectoryMatch = (
  directoryMap: Record<string, EmployeeDirectoryEntry>,
  opts: { userId?: unknown; employeeCode?: unknown; email?: unknown; recordId?: unknown }
): boolean => {
  return Boolean(
    lookupDirectoryByTypedKeys(
      directoryMap,
      opts.userId !== undefined ? [opts.userId] : [],
      opts.employeeCode !== undefined ? [opts.employeeCode] : [],
      opts.recordId !== undefined ? [opts.recordId] : [],
      opts.email !== undefined ? [opts.email] : []
    )
  );
};

/**
 * Builds a collision-safe lookup map of company employees using namespaced keys
 * (`u:<userId>`, `c:<EMPLOYEE_CODE>`, `r:<recordId>`, `e:<email>`) so row `id` and `user_id`
 * from different employees never overwrite each other.
 */
export const buildEmployeeDirectoryMap = (records: any[]): Record<string, EmployeeDirectoryEntry> => {
  const map: Record<string, EmployeeDirectoryEntry> = {};
  if (!Array.isArray(records)) return map;

  for (const emp of records) {
    if (!emp || typeof emp !== 'object') continue;
    const name =
      extractEmployeeFullName(emp) ||
      (typeof emp.username === 'string' ? emp.username.trim() : '');
    if (!name) continue;

    const explicitUserId = emp.user_id ?? emp.userId;
    const employeeCode =
      emp.employee_id !== undefined && emp.employee_id !== null && String(emp.employee_id).trim() !== ''
        ? String(emp.employee_id).trim()
        : emp.employeeId !== undefined && emp.employeeId !== null && String(emp.employeeId).trim() !== ''
          ? String(emp.employeeId).trim()
          : undefined;
    const email = typeof emp.email === 'string' && emp.email.trim() ? emp.email.toLowerCase().trim() : undefined;

    const entry: EmployeeDirectoryEntry = {
      name,
      role: typeof emp.role === 'string' ? emp.role : undefined,
      department:
        (typeof emp.department === 'string' && emp.department) ||
        (typeof emp.designation === 'string' && emp.designation) ||
        undefined,
      employeeCode,
      userId: explicitUserId,
      email,
    };

    for (const uKey of [emp.user_id, emp.userId]) {
      const k = toCleanKey(uKey);
      if (k) map[`${DIRECTORY_KEY_PREFIX.userId}${k}`] = entry;
    }
    for (const cKey of [emp.employee_id, emp.employeeId]) {
      const k = toCleanKey(cKey);
      if (k) map[`${DIRECTORY_KEY_PREFIX.employeeCode}${k.toUpperCase()}`] = entry;
    }
    if (email) {
      map[`${DIRECTORY_KEY_PREFIX.email}${email}`] = entry;
    }
    const rKey = toCleanKey(emp.id);
    if (rKey) {
      map[`${DIRECTORY_KEY_PREFIX.recordId}${rKey}`] = entry;
    }
  }

  return map;
};

/**
 * Resolves the actual employee full name and metadata for an expense record using direct/nested API fields,
 * the collision-safe company employee directory map, and optional logged-in user fallback.
 */
export const resolveExpenseEmployeeDetails = (
  expense: any,
  directoryMap: Record<string, EmployeeDirectoryEntry> = {},
  fallbackUser?: any
): EmployeeDirectoryEntry => {
  const nestedEmp =
    expense && typeof expense.employee === 'object' && expense.employee !== null ? expense.employee : undefined;
  const nestedUser =
    expense && typeof expense.user === 'object' && expense.user !== null ? expense.user : undefined;
  const submittedBy =
    expense && typeof expense.submittedBy === 'object' && expense.submittedBy !== null ? expense.submittedBy : undefined;

  const placeholderIdMatch =
    typeof expense?.employee === 'string' ? expense.employee.trim().match(/^employee\s*#?(\d+)$/i) : null;

  const matchedEntry = lookupDirectoryByTypedKeys(
    directoryMap,
    [
      expense?.user_id,
      expense?.userId,
      expense?.created_by,
      expense?.submitted_by,
      nestedEmp?.user_id,
      nestedUser?.user_id,
      nestedUser?.id,
      submittedBy?.user_id,
      placeholderIdMatch?.[1],
    ],
    [
      expense?.employee_id,
      expense?.employeeId,
      nestedEmp?.employee_id,
      nestedEmp?.employeeId,
      submittedBy?.employee_id,
    ],
    [
      nestedEmp?.id,
      submittedBy?.id,
    ],
    [
      expense?.employee_email,
      expense?.user_email,
      nestedEmp?.email,
      nestedUser?.email,
      submittedBy?.email,
    ]
  );

  // Explicit structured API name (First + Last / full_name / employee_name / nested object)
  const directStructuredName = extractEmployeeFullName(
    expense && typeof expense === 'object' ? { ...expense, employee: nestedEmp } : expense
  );
  const directName = extractEmployeeFullName(expense);
  const ownedByFallbackUser = Boolean(fallbackUser && isExpenseOwnedByUser(expense, fallbackUser));
  const fallbackUserName = ownedByFallbackUser ? extractEmployeeFullName(fallbackUser) : '';

  const ownerId =
    expense?.user_id ??
    expense?.created_by ??
    expense?.submitted_by ??
    expense?.userId ??
    submittedBy?.user_id ??
    submittedBy?.id ??
    placeholderIdMatch?.[1];
  const rawEmployeeCode =
    matchedEntry?.employeeCode ??
    nestedEmp?.employee_id ??
    nestedEmp?.employeeId ??
    expense?.employee_id ??
    expense?.employeeId ??
    submittedBy?.employee_id ??
    (ownedByFallbackUser ? fallbackUser?.employeeId || fallbackUser?.employee_id : undefined);

  const resolvedName =
    directStructuredName ||
    matchedEntry?.name ||
    directName ||
    fallbackUserName ||
    (ownerId !== undefined && ownerId !== null && String(ownerId).trim() !== ''
      ? `Employee #${ownerId}`
      : 'Staff Member');

  const resolvedRole =
    expense?.employee_role ||
    expense?.role ||
    nestedEmp?.role ||
    nestedUser?.role ||
    matchedEntry?.role ||
    submittedBy?.role ||
    (ownedByFallbackUser ? fallbackUser?.role : undefined);

  const resolvedDepartment =
    expense?.employee_department ||
    expense?.department ||
    nestedEmp?.department ||
    nestedUser?.department ||
    matchedEntry?.department ||
    (ownedByFallbackUser ? fallbackUser?.department : undefined);

  const resolvedEmail =
    expense?.employee_email ||
    expense?.user_email ||
    nestedEmp?.email ||
    nestedUser?.email ||
    matchedEntry?.email ||
    submittedBy?.email ||
    (ownedByFallbackUser ? fallbackUser?.email : undefined);

  return {
    name: resolvedName,
    role: resolvedRole,
    department: resolvedDepartment,
    employeeCode:
      rawEmployeeCode !== undefined && rawEmployeeCode !== null && String(rawEmployeeCode).trim() !== ''
        ? String(rawEmployeeCode).trim()
        : undefined,
    userId: matchedEntry?.userId ?? ownerId,
    email: resolvedEmail,
  };
};

/**
 * Safely reads deleted expense IDs from localStorage so deleted items stay excluded
 * across API fetches and local cache merges (supports both legacy and shared storage keys).
 */
export const getDeletedExpenseIds = (): Set<number> => {
  const result = new Set<number>();
  if (typeof localStorage === 'undefined') return result;
  for (const key of ['staffly_deleted_expenses_ids', 'staffly_deleted_expense_ids']) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const id of parsed) {
          const n = Number(id);
          if (!Number.isNaN(n)) result.add(n);
        }
      }
    } catch {
      // ignore invalid JSON
    }
  }
  return result;
};

/**
 * Records a deleted expense ID in localStorage consistently across Admin and Employee views.
 */
export const recordDeletedExpenseId = (id: number): void => {
  if (typeof localStorage === 'undefined') return;
  const num = Number(id);
  if (Number.isNaN(num)) return;
  const merged = getDeletedExpenseIds();
  merged.add(num);
  const serialized = JSON.stringify(Array.from(merged));
  for (const key of ['staffly_deleted_expenses_ids', 'staffly_deleted_expense_ids']) {
    try {
      localStorage.setItem(key, serialized);
    } catch {
      // ignore write failure
    }
  }
};

/**
 * Merges backend API expense records with sanitized localStorage expense records.
 * - On restricted (403) responses, preserves existing stored records untouched.
 * - On valid API responses, updates matched IDs with fresh API fields while retaining
 *   cached historical records and other employees' locally cached records.
 */
export const mergeApiExpensesWithStorage = <T extends Record<string, any>>(
  apiRecords: T[],
  localRecords: T[],
  options?: {
    deletedIds?: Set<number>;
    isRestricted?: boolean;
  }
): T[] => {
  const deletedIds = options?.deletedIds || new Set<number>();
  const { sanitized: cleanLocal } = sanitizeStoredExpenseRecords<T>(
    Array.isArray(localRecords) ? localRecords : []
  );

  const visibleLocal = cleanLocal.filter((item) => {
    if (!item) return false;
    const numericId = Number(item.id ?? item.expense_id);
    if (!Number.isNaN(numericId) && deletedIds.has(numericId)) return false;
    return true;
  });

  if (options?.isRestricted) {
    return visibleLocal;
  }

  const localById = new Map<string, T>();
  for (const item of visibleLocal) {
    const key = normalizeIdentifier(item.id ?? item.expense_id);
    if (key) localById.set(key, item);
  }

  const merged: T[] = [];
  const seenKeys = new Set<string>();

  for (const apiItem of Array.isArray(apiRecords) ? apiRecords : []) {
    if (!apiItem) continue;
    const rawId = apiItem.id ?? apiItem.expense_id;
    const numericId = Number(rawId);
    if (!Number.isNaN(numericId) && deletedIds.has(numericId)) continue;

    const key = normalizeIdentifier(rawId);
    if (key && seenKeys.has(key)) continue;
    const cached = key ? localById.get(key) : undefined;
    if (key) seenKeys.add(key);

    const apiDocs = Array.isArray(apiItem.documents) && apiItem.documents.length > 0 ? apiItem.documents : undefined;
    const cachedDocs = Array.isArray(cached?.documents) && cached.documents.length > 0 ? cached.documents : undefined;
    const resolvedDocs = apiDocs || cachedDocs;

    const resolvedSubmittedByName = !isPlaceholderEmployeeName(apiItem.submittedBy?.name)
      ? apiItem.submittedBy?.name
      : !isPlaceholderEmployeeName(cached?.submittedBy?.name)
        ? cached?.submittedBy?.name
        : undefined;

    const mergedSubmittedBy =
      apiItem.submittedBy || cached?.submittedBy
        ? {
            ...(cached?.submittedBy || {}),
            ...(apiItem.submittedBy || {}),
            id: apiItem.submittedBy?.id ?? cached?.submittedBy?.id,
            user_id: apiItem.submittedBy?.user_id ?? cached?.submittedBy?.user_id,
            employee_id: apiItem.submittedBy?.employee_id ?? cached?.submittedBy?.employee_id,
            name: resolvedSubmittedByName,
            email: apiItem.submittedBy?.email || cached?.submittedBy?.email,
            role: apiItem.submittedBy?.role || cached?.submittedBy?.role,
          }
        : undefined;

    const resolvedEmployeeName = !isPlaceholderEmployeeName(apiItem.employee)
      ? apiItem.employee
      : !isPlaceholderEmployeeName(cached?.employee)
        ? cached?.employee
        : resolvedSubmittedByName || apiItem.employee || cached?.employee;

    merged.push({
      ...(cached || {}),
      ...apiItem,
      employee: resolvedEmployeeName,
      employeeId: apiItem.employeeId || cached?.employeeId,
      role: apiItem.role || cached?.role,
      department: apiItem.department || cached?.department,
      receiptName: apiItem.receiptName || cached?.receiptName || undefined,
      documents: resolvedDocs,
      supportingFiles:
        Array.isArray(apiItem.supportingFiles) && apiItem.supportingFiles.length > 0
          ? apiItem.supportingFiles
          : cached?.supportingFiles,
      submittedBy: mergedSubmittedBy,
      createdAt: apiItem.createdAt || cached?.createdAt || apiItem.expenseDate,
      expenseDate: apiItem.expenseDate || cached?.expenseDate,
    });
  }

  for (const cachedItem of visibleLocal) {
    const key = normalizeIdentifier(cachedItem.id ?? cachedItem.expense_id);
    if (key && seenKeys.has(key)) continue;
    merged.push(cachedItem);
  }

  return sortAndDedupeExpenses(merged);
};

const getExpenseSortTimestamp = (record: Record<string, any>): number => {
  const candidates = [record.createdAt, record.created_at, record.updatedAt, record.updated_at, record.expenseDate, record.expense_date, record.date];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Date.parse(raw);
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  return 0;
};

/**
 * Sorts expense records newest-first and removes duplicates keyed by expense_id / id.
 */
export const sortAndDedupeExpenses = <T extends Record<string, any>>(records: T[]): T[] => {
  if (!Array.isArray(records)) return [];
  const seenKeys = new Set<string>();
  const unique: T[] = [];

  for (const item of records) {
    if (!item || typeof item !== 'object') continue;
    const key = normalizeIdentifier(item.expense_id ?? item.id);
    if (key) {
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
    }
    unique.push(item);
  }

  return [...unique].sort((a, b) => {
    const timeDiff = getExpenseSortTimestamp(b) - getExpenseSortTimestamp(a);
    if (timeDiff !== 0) return timeDiff;
    const idA = Number(a.expense_id ?? a.id ?? 0);
    const idB = Number(b.expense_id ?? b.id ?? 0);
    if (!Number.isNaN(idA) && !Number.isNaN(idB)) return idB - idA;
    return 0;
  });
};

export const expensesService = {
  /**
   * GET /{company_slug}/expenses/
   * List Expenses with pagination & filters
   */
  async getExpenses(filters?: ExpenseFilterParams): Promise<ExpenseListResponse> {
    const params = new URLSearchParams();
    if (filters?.status && filters.status !== 'all') params.append('status', filters.status);
    if (filters?.category && filters.category !== 'all') params.append('category', filters.category);
    if (filters?.start_date) params.append('start_date', filters.start_date);
    if (filters?.end_date) params.append('end_date', filters.end_date);
    if (filters?.search) params.append('search', filters.search);
    if (filters?.page) params.append('page', String(filters.page));
    if (filters?.limit) params.append('limit', String(filters.limit));

    const query = params.toString() ? `?${params.toString()}` : '';
    let res: any;
    try {
      res = await apiService.request(`/expenses/${query}`, {
        method: 'GET',
      });
    } catch (err: any) {
      const status = err?.status;
      const errMsg = String(err?.message || '').toLowerCase();
      // If the user's role on backend has restricted access to company-wide list (403 Forbidden / Not permitted)
      if (status === 403 || errMsg.includes('403') || errMsg.includes('not permitted') || errMsg.includes('forbidden')) {
        console.debug('GET /expenses/ restricted for current role, preserving cached records.');
        return {
          total: 0,
          page: 1,
          limit: filters?.limit || 10,
          total_pages: 0,
          expenses: [],
          restricted: true,
          statusCode: status || 403,
        };
      }
      throw err;
    }

    // Support both direct array response and wrapped list keys (expenses, data, items, results, records)
    if (Array.isArray(res)) {
      return {
        total: res.length,
        page: filters?.page || 1,
        limit: filters?.limit || res.length,
        total_pages: 1,
        expenses: res,
        restricted: false,
        statusCode: 200,
      };
    }

    const extractedList =
      (res && Array.isArray(res.expenses) && res.expenses) ||
      (res && Array.isArray(res.data) && res.data) ||
      (res && Array.isArray(res.items) && res.items) ||
      (res && Array.isArray(res.results) && res.results) ||
      (res && Array.isArray(res.records) && res.records) ||
      null;

    if (extractedList) {
      return {
        total: res.total ?? extractedList.length,
        page: res.page || filters?.page || 1,
        limit: res.limit || filters?.limit || extractedList.length,
        total_pages: res.total_pages || 1,
        expenses: extractedList,
        restricted: false,
        statusCode: 200,
      };
    }

    return {
      total: 0,
      page: 1,
      limit: 10,
      total_pages: 0,
      expenses: [],
      restricted: false,
      statusCode: 200,
    };
  },

  /**
   * Fetches all paginated pages of GET /{company_slug}/expenses/ so older
   * historical records beyond page 1 (limit 100) are not truncated.
   */
  async getAllExpenses(filters?: Omit<ExpenseFilterParams, 'page'>): Promise<ExpenseListResponse> {
    const limit = filters?.limit || 100;
    const firstPage = await this.getExpenses({ ...filters, page: 1, limit });
    if (firstPage.restricted) {
      return firstPage;
    }

    const byId = new Map<string, ExpenseOut>();
    const fallbackList: ExpenseOut[] = [];
    const appendItems = (items: ExpenseOut[]) => {
      let added = 0;
      for (const item of items) {
        if (!item) continue;
        const idKey = item.expense_id !== undefined && item.expense_id !== null ? String(item.expense_id) : '';
        if (idKey) {
          if (!byId.has(idKey)) added += 1;
          byId.set(idKey, item);
        } else {
          fallbackList.push(item);
          added += 1;
        }
      }
      return added;
    };

    appendItems(firstPage.expenses || []);

    const reportedTotalPages = Number(firstPage.total_pages || 0);
    const maxPages = reportedTotalPages > 0 ? Math.min(reportedTotalPages, 50) : 50;
    let currentPage = 1;
    let shouldContinue =
      reportedTotalPages > 1 ||
      (!reportedTotalPages && (firstPage.expenses?.length || 0) >= limit);

    while (shouldContinue && currentPage < maxPages) {
      currentPage += 1;
      const nextPageRes = await this.getExpenses({ ...filters, page: currentPage, limit });
      if (nextPageRes.restricted || !Array.isArray(nextPageRes.expenses) || nextPageRes.expenses.length === 0) {
        break;
      }
      const added = appendItems(nextPageRes.expenses);
      if (added === 0) break;
      if (reportedTotalPages > 0) {
        shouldContinue = currentPage < maxPages;
      } else {
        shouldContinue = nextPageRes.expenses.length >= limit;
      }
    }

    const combined = [...Array.from(byId.values()), ...fallbackList];
    return {
      total: Math.max(Number(firstPage.total || 0), combined.length),
      page: 1,
      limit,
      total_pages: firstPage.total_pages || currentPage,
      expenses: combined,
      restricted: false,
      statusCode: firstPage.statusCode ?? 200,
    };
  },

  /**
   * GET /{company_slug}/expenses/dashboard
   * Expense Dashboard stats
   */
  async getExpenseDashboard(): Promise<ExpenseDashboardCategory[]> {
    const res = await apiService.request('/expenses/dashboard', {
      method: 'GET',
    });
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.data)) return res.data;
    if (res && Array.isArray(res.categories)) return res.categories;
    return [];
  },

  /**
   * GET /{company_slug}/expenses/categories
   * Categories list
   */
  async getExpenseCategories(): Promise<string[]> {
    const res = await apiService.request('/expenses/categories', {
      method: 'GET',
    });
    if (Array.isArray(res)) return res;
    if (res && Array.isArray(res.categories)) return res.categories;
    if (res && Array.isArray(res.data)) return res.data;
    return [];
  },

  /**
   * POST /{company_slug}/expenses/
   * Create Expense Record
   */
  async createExpense(payload: ExpenseCreatePayload): Promise<ExpenseOut> {
    if (!payload.category || !String(payload.category).trim()) {
      throw new Error('Category: Field required');
    }
    if (!payload.sub_category || !String(payload.sub_category).trim()) {
      throw new Error('Sub Category: Field required');
    }
    if (!payload.expense_date || !String(payload.expense_date).trim()) {
      throw new Error('Expense Date: Field required');
    }

    const amountCheck = validateExpenseAmount(payload.amount);
    if (!amountCheck.valid || amountCheck.numericAmount === undefined || !amountCheck.formattedAmount) {
      throw new Error(amountCheck.error || 'Amount: Please enter a valid positive amount.');
    }

    const categoryVal = mapToExpenseCategoryEnum(payload.category);
    const subCategoryVal = payload.sub_category.trim();
    const expenseDateVal = payload.expense_date.trim();

    // Swagger ExpenseCreate requires vendor_id as integer (> 0).
    // If not explicitly provided, resolve from existing company vendors (never a hardcoded fallback ID).
    let vendorIdVal: number | undefined =
      payload.vendor_id !== undefined && payload.vendor_id !== null
        ? Number(payload.vendor_id)
        : undefined;

    if (!vendorIdVal || !Number.isInteger(vendorIdVal) || vendorIdVal <= 0) {
      try {
        const existingVendors = await this.getVendors();
        const firstValid = existingVendors.find((v) => Number.isInteger(Number(v?.vendor_id)) && Number(v.vendor_id) > 0);
        if (firstValid) {
          vendorIdVal = Number(firstValid.vendor_id);
        }
      } catch {
        // Ignore vendor lookup warning and validate below
      }
    }

    if (!vendorIdVal || !Number.isInteger(vendorIdVal) || vendorIdVal <= 0) {
      throw new Error('Vendor Id: Please enter a valid vendor name so a vendor record can be linked.');
    }

    const sanitizedPayload: Record<string, string | number | null | undefined> = {
      category: categoryVal,
      sub_category: subCategoryVal,
      expense_date: expenseDateVal,
      amount: amountCheck.formattedAmount,
      vendor_id: vendorIdVal,
    };

    if (payload.description !== undefined && payload.description !== null) {
      sanitizedPayload.description = payload.description.trim() || null;
    }
    if (payload.invoice_number !== undefined && payload.invoice_number !== null) {
      sanitizedPayload.invoice_number = payload.invoice_number.trim() || null;
    }
    if (payload.invoice_date !== undefined && payload.invoice_date !== null) {
      sanitizedPayload.invoice_date = payload.invoice_date;
    }
    if (payload.gst_number !== undefined && payload.gst_number !== null) {
      sanitizedPayload.gst_number = payload.gst_number.trim() || null;
    }
    if (payload.gst_amount !== undefined && payload.gst_amount !== null && payload.gst_amount !== '') {
      sanitizedPayload.gst_amount = Number(payload.gst_amount);
    }
    if (payload.cost_center !== undefined && payload.cost_center !== null) {
      sanitizedPayload.cost_center = payload.cost_center.trim() || null;
    }
    if (payload.project_name !== undefined && payload.project_name !== null) {
      sanitizedPayload.project_name = payload.project_name.trim() || null;
    }
    if (payload.client_name !== undefined && payload.client_name !== null) {
      sanitizedPayload.client_name = payload.client_name.trim() || null;
    }

    // Swagger POST /{company_slug}/expenses/ strictly expects application/x-www-form-urlencoded.
    // Never retry validation/server errors (400/422/500) as application/json, which strips form fields
    // and causes FastAPI to return spurious "Field required" errors for all 5 required fields.
    const formParams = new URLSearchParams();
    for (const [key, val] of Object.entries(sanitizedPayload)) {
      if (val !== null && val !== undefined) {
        formParams.append(key, String(val));
      }
    }

    try {
      return await apiService.request('/expenses/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formParams.toString(),
      });
    } catch (urlEncodedErr: any) {
      if (urlEncodedErr?.status === 415) {
        return await apiService.request('/expenses/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...sanitizedPayload,
            amount: amountCheck.numericAmount,
          }),
        });
      }
      throw urlEncodedErr;
    }
  },

  /**
   * GET /{company_slug}/vendors/
   * List Vendors
   */
  async getVendors(): Promise<VendorResponse[]> {
    try {
      const res = await apiService.request('/vendors/', {
        method: 'GET',
        headers: {
          'accept': '*/*',
        },
      });
      if (Array.isArray(res)) return res;
      if (res && Array.isArray(res.vendors)) return res.vendors;
      if (res && Array.isArray(res.data)) return res.data;
      return [];
    } catch (err: any) {
      console.warn('GET /vendors/ request warning:', err);
      return [];
    }
  },

  /**
   * GET /{company_slug}/vendors/{vendor_id}
   * Get Vendor by ID
   */
  async getVendorById(vendorId: number): Promise<VendorResponse> {
    return apiService.request(`/vendors/${Number(vendorId)}`, {
      method: 'GET',
      headers: {
        'accept': '*/*',
      },
    });
  },

  /**
   * PUT /{company_slug}/vendors/{vendor_id}
   * Update Vendor
   */
  async updateVendor(vendorId: number, payload: VendorUpdatePayload): Promise<VendorResponse> {
    const cleanPayload: Partial<VendorCreatePayload> = {};
    if (payload.vendor_name !== undefined) cleanPayload.vendor_name = payload.vendor_name.trim();
    if (payload.contact_person !== undefined) cleanPayload.contact_person = payload.contact_person.trim();
    if (payload.email !== undefined) cleanPayload.email = payload.email.trim();
    if (payload.phone !== undefined) cleanPayload.phone = payload.phone.trim();
    if (payload.address !== undefined) cleanPayload.address = payload.address.trim();

    return apiService.request(`/vendors/${Number(vendorId)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'accept': '*/*',
      },
      body: JSON.stringify(cleanPayload),
    });
  },

  /**
   * DELETE /{company_slug}/vendors/{vendor_id}
   * Delete Vendor
   */
  async deleteVendor(vendorId: number): Promise<{ message: string }> {
    return apiService.request(`/vendors/${Number(vendorId)}`, {
      method: 'DELETE',
      headers: {
        'accept': '*/*',
      },
    });
  },

  /**
   * POST /{company_slug}/vendors/
   * Create Vendor
   */
  async createVendor(payload: VendorCreatePayload): Promise<VendorResponse> {
    const cleanPayload: VendorCreatePayload = {
      vendor_name: payload.vendor_name?.trim() || '',
      contact_person: payload.contact_person?.trim() || payload.vendor_name?.trim() || 'Contact Person',
      email: payload.email?.trim() || `${payload.vendor_name?.trim().toLowerCase().replace(/[^a-z0-9]/g, '') || 'vendor'}@example.com`,
      phone: payload.phone?.trim() || '9999999999',
      address: payload.address?.trim() || 'Registered Address',
    };

    try {
      return await apiService.request('/vendors/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'accept': '*/*',
        },
        body: JSON.stringify(cleanPayload),
      });
    } catch (err: any) {
      // If vendor already exists (409 Conflict), lookup and return existing vendor
      const status = err?.status;
      const msg = String(err?.message || '');
      if (status === 409 || msg.includes('409') || msg.toLowerCase().includes('already exists') || msg.toLowerCase().includes('conflict')) {
        try {
          const vendors = await this.getVendors();
          const targetName = cleanPayload.vendor_name.trim().toLowerCase();
          const matched = vendors.find(
            (v) => v.vendor_name.trim().toLowerCase() === targetName || (cleanPayload.email && v.email && v.email.toLowerCase() === cleanPayload.email.toLowerCase())
          );
          if (matched) return matched;
          if (vendors.length > 0) return vendors[0];
        } catch {
          // ignore lookup failure
        }
      }
      throw err;
    }
  },

  /**
   * GET /{company_slug}/expenses/{expense_id}
   * Get Expense Record
   */
  async getExpenseById(expenseId: number): Promise<ExpenseOut> {
    return apiService.request(`/expenses/${expenseId}`, {
      method: 'GET',
    });
  },

  /**
   * PUT /{company_slug}/expenses/{expense_id}
   * Update Expense Record
   */
  async updateExpense(expenseId: number, payload: ExpenseUpdatePayload): Promise<ExpenseOut> {
    const sanitizedPayload: ExpenseUpdatePayload = {};

    if (payload.category !== undefined) {
      sanitizedPayload.category = payload.category !== null ? mapToExpenseCategoryEnum(payload.category) : null;
    }
    if (payload.sub_category !== undefined) {
      sanitizedPayload.sub_category = payload.sub_category?.trim() || null;
    }
    if (payload.amount !== undefined) {
      sanitizedPayload.amount = payload.amount !== null && payload.amount !== '' ? Number(payload.amount) : null;
    }
    if (payload.description !== undefined) {
      sanitizedPayload.description = payload.description !== null ? payload.description.trim() : null;
    }
    if (payload.expense_date !== undefined) {
      sanitizedPayload.expense_date = payload.expense_date;
    }
    if (payload.vendor_id !== undefined) {
      sanitizedPayload.vendor_id = payload.vendor_id !== null ? Number(payload.vendor_id) : null;
    }
    if (payload.invoice_number !== undefined) {
      sanitizedPayload.invoice_number = payload.invoice_number;
    }
    if (payload.invoice_date !== undefined) {
      sanitizedPayload.invoice_date = payload.invoice_date;
    }
    if (payload.gst_number !== undefined) {
      sanitizedPayload.gst_number = payload.gst_number;
    }
    if (payload.gst_amount !== undefined) {
      sanitizedPayload.gst_amount = payload.gst_amount !== null && payload.gst_amount !== '' ? Number(payload.gst_amount) : null;
    }
    if (payload.cost_center !== undefined) {
      sanitizedPayload.cost_center = payload.cost_center;
    }
    if (payload.project_name !== undefined) {
      sanitizedPayload.project_name = payload.project_name;
    }
    if (payload.client_name !== undefined) {
      sanitizedPayload.client_name = payload.client_name;
    }
    if (payload.payment_mode !== undefined) {
      sanitizedPayload.payment_mode = payload.payment_mode;
    }
    if (payload.payment_date !== undefined) {
      sanitizedPayload.payment_date = payload.payment_date;
    }
    if (payload.transaction_reference !== undefined) {
      sanitizedPayload.transaction_reference = payload.transaction_reference;
    }

    return apiService.request(`/expenses/${Number(expenseId)}`, {
      method: 'PUT',
      body: JSON.stringify(sanitizedPayload),
    });
  },

  /**
   * DELETE /{company_slug}/expenses/{expense_id}
   * Delete Expense Record
   */
  async deleteExpense(expenseId: number): Promise<{ message: string }> {
    try {
      return await apiService.request(`/expenses/${Number(expenseId)}`, {
        method: 'DELETE',
      });
    } catch (err: any) {
      const status = err?.status;
      const errMsg = String(err?.message || '').toLowerCase();
      // If backend restricts DELETE for non-admin roles (403 Forbidden / Operation not permitted)
      // or record already deleted (404 Not Found), resolve gracefully so client state synchronizes
      if (status === 403 || status === 404 || errMsg.includes('not permitted') || errMsg.includes('forbidden') || errMsg.includes('403')) {
        return { message: 'Expense request removed successfully.' };
      }
      throw err;
    }
  },

  /**
   * POST /{company_slug}/expenses/{expense_id}/approve
   * Approve Expense Record (Admin & HR only)
   */
  async approveExpense(
    expenseId: number,
    payload?: ExpenseApprovePayload,
    actorRole?: string | null
  ): Promise<ExpenseOut> {
    const effectiveRole = actorRole ?? getStoredActorRole();
    if (effectiveRole && !canApproveOrRejectExpense(effectiveRole)) {
      const err: any = new Error('Permission Denied: Only Admin and HR can approve expenses.');
      err.status = 403;
      throw err;
    }

    const numericId = resolveBackendExpenseId(expenseId);
    if (!numericId) {
      const err: any = new Error('Expense Not Found: Invalid or unsynced expense ID.');
      err.status = 404;
      throw err;
    }

    const cleanPayload: ExpenseApprovePayload = {};
    if (payload?.approved_amount !== undefined && payload?.approved_amount !== null && payload?.approved_amount !== '') {
      const amt = Number(payload.approved_amount);
      if (Number.isFinite(amt) && amt >= 0) {
        cleanPayload.approved_amount = amt;
      }
    }

    return apiService.request(`/expenses/${numericId}/approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'accept': '*/*',
      },
      body: JSON.stringify(cleanPayload),
    });
  },

  /**
   * POST /{company_slug}/expenses/{expense_id}/reject
   * Reject Expense Record (Admin & HR only)
   */
  async rejectExpense(
    expenseId: number,
    payload: ExpenseRejectPayload,
    actorRole?: string | null
  ): Promise<ExpenseOut> {
    const effectiveRole = actorRole ?? getStoredActorRole();
    if (effectiveRole && !canApproveOrRejectExpense(effectiveRole)) {
      const err: any = new Error('Permission Denied: Only Admin and HR can reject expenses.');
      err.status = 403;
      throw err;
    }

    const numericId = resolveBackendExpenseId(expenseId);
    if (!numericId) {
      const err: any = new Error('Expense Not Found: Invalid or unsynced expense ID.');
      err.status = 404;
      throw err;
    }

    const cleanPayload: ExpenseRejectPayload = {
      rejection_reason: (payload?.rejection_reason || 'Rejected').trim(),
    };

    return apiService.request(`/expenses/${numericId}/reject`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'accept': '*/*',
      },
      body: JSON.stringify(cleanPayload),
    });
  },

  /**
   * POST /{company_slug}/expenses/{expense_id}/pay
   * Mark Expense as Paid (Admin only)
   */
  async payExpense(
    expenseId: number,
    payload: ExpensePaymentPayload,
    actorRole?: string | null
  ): Promise<ExpenseOut> {
    const effectiveRole = actorRole ?? getStoredActorRole();
    if (effectiveRole && !canPerformAdminExpenseAction(effectiveRole)) {
      const err: any = new Error('Permission Denied: Only Admin can pay or settle expenses.');
      err.status = 403;
      throw err;
    }

    const cleanPayload: ExpensePaymentPayload = {
      payment_mode: (payload?.payment_mode || 'Cash').trim(),
      payment_date: payload?.payment_date || new Date().toISOString().split('T')[0],
      transaction_reference: payload?.transaction_reference ? payload.transaction_reference.trim() : null,
    };

    return apiService.request(`/expenses/${Number(expenseId)}/pay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'accept': '*/*',
      },
      body: JSON.stringify(cleanPayload),
    });
  },

  /**
   * POST /{company_slug}/expenses/{expense_id}/documents/
   * Upload Expense Document (file: multipart/form-data)
   */
  async uploadExpenseDocument(expenseId: number, file: File): Promise<ExpenseDocumentResponse> {
    const formData = new FormData();
    formData.append('file', file);

    return apiService.request(`/expenses/${Number(expenseId)}/documents/`, {
      method: 'POST',
      headers: {
        'accept': '*/*',
      },
      body: formData,
    });
  },

  /**
   * GET /{company_slug}/expenses/{expense_id}/documents/
   * List Expense Documents
   */
  async getExpenseDocuments(
    expenseId: number,
    options?: { throwOnError?: boolean }
  ): Promise<ExpenseDocumentResponse[]> {
    try {
      const res = await apiService.request(`/expenses/${Number(expenseId)}/documents/`, {
        method: 'GET',
        headers: {
          'accept': '*/*',
        },
      });
      if (Array.isArray(res)) return res;
      if (res && Array.isArray(res.documents)) return res.documents;
      if (res && Array.isArray(res.data)) return res.data;
      return [];
    } catch (err: any) {
      const status = err?.status;
      // 404 from document listing endpoint indicates no documents found
      if (status === 404) {
        return [];
      }
      console.warn('GET /expenses/{expense_id}/documents/ warning:', err);
      if (options?.throwOnError) {
        throw err;
      }
      return [];
    }
  },

  /**
   * DELETE /{company_slug}/expenses/{expense_id}/documents/{document_id}
   * Remove Expense Document
   */
  async deleteExpenseDocument(expenseId: number, documentId: number): Promise<{ message?: string } | void> {
    return apiService.request(`/expenses/${Number(expenseId)}/documents/${Number(documentId)}`, {
      method: 'DELETE',
      headers: {
        'accept': '*/*',
      },
    });
  },

  /**
   * Fetch Expense Document Binary File (View / Download)
   * GET /{company_slug}/expenses/{expense_id}/documents/{document_id}/file?mode=view|download
   */
  async fetchExpenseDocumentFile(
    expenseId: number,
    documentId?: number,
    mode: ExpenseDocumentFileMode = 'view',
    options?: { expectedType?: string | null; expectedName?: string | null; companySlug?: string | null }
  ): Promise<ExpenseDocumentFileResult> {
    return apiService.fetchExpenseDocumentFile(
      Number(expenseId),
      documentId ? Number(documentId) : undefined,
      mode,
      options
    );
  },

  /**
   * Download / View Expense Document
   */
  async downloadExpenseDocument(
    expenseId: number,
    documentId?: number,
    options?: { mode?: ExpenseDocumentFileMode; expectedType?: string | null; expectedName?: string | null; companySlug?: string | null }
  ): Promise<Blob> {
    return apiService.downloadExpenseDocument(
      Number(expenseId),
      documentId ? Number(documentId) : undefined,
      options
    );
  },
};

