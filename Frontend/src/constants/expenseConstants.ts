import { ExpenseDocumentResponse } from '@/services/expensesService';

export type ExpenseCategory =
  | 'travel_conveyance'
  | 'food_refreshments'
  | 'office_supplies'
  | 'stationery'
  | 'electricity'
  | 'internet_telephone'
  | 'rent_maintenance'
  | 'software_subscription'
  | 'employee_welfare'
  | 'client_meeting'
  | 'marketing'
  | 'courier'
  | 'repairs_maintenance'
  | 'miscellaneous';

export const EXPENSE_CATEGORIES: { value: ExpenseCategory; label: string }[] = [
  { value: 'travel_conveyance', label: 'Travel & Conveyance' },
  { value: 'food_refreshments', label: 'Food & Refreshments' },
  { value: 'office_supplies', label: 'Office Supplies' },
  { value: 'stationery', label: 'Stationery' },
  { value: 'electricity', label: 'Electricity' },
  { value: 'internet_telephone', label: 'Internet & Telephone' },
  { value: 'rent_maintenance', label: 'Rent & Maintenance' },
  { value: 'software_subscription', label: 'Software / Subscription' },
  { value: 'employee_welfare', label: 'Employee Welfare' },
  { value: 'client_meeting', label: 'Client Meeting' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'courier', label: 'Courier' },
  { value: 'repairs_maintenance', label: 'Repairs & Maintenance' },
  { value: 'miscellaneous', label: 'Miscellaneous' },
];

// Dependent Category and Sub-category Mapping
export const CATEGORY_SUBCATEGORY_MAP: Record<string, string[]> = {
  travel_conveyance: ['Taxi / Cab', 'Flight', 'Fuel / Mileage', 'Train / Metro', 'Auto / Bus', 'Parking & Toll'],
  food_refreshments: ['Client Lunch / Dinner', 'Team Lunch', 'Daily Snacks & Beverages', 'Overtime Meal'],
  office_supplies: ['Desk Accessories', 'Printer Cartridges', 'Pantry Essentials', 'Cleaning Supplies'],
  stationery: ['Notepads & Pens', 'Printing Paper', 'Folders & Binders', 'Stamps & Envelopes'],
  electricity: ['Office Utility Power', 'Generator Fuel / Back-up'],
  internet_telephone: ['Office Broadband / Fiber', 'Mobile Bill Reimbursement', 'VoIP / Landline'],
  rent_maintenance: ['Office Space Rent', 'HVAC / AC Maintenance', 'Building Maintenance Charges', 'Plumbing / Electrical Repairs'],
  software_subscription: ['Cloud Hosting (AWS/GCP/Azure)', 'SaaS Tools & Licenses', 'Developer Tools', 'Domain & Security Certificates'],
  employee_welfare: ['Team Outing', 'Employee Health / Medical First Aid', 'Celebrations & Festivals', 'Training / Workshop'],
  client_meeting: ['Conference Room Rental', 'Client Entertainment', 'Gifts / Hampers for Clients'],
  marketing: ['Online Ads (Google/Meta)', 'Print Material / Brochures', 'Events & Sponsorship', 'Promotional Merchandise'],
  courier: ['Domestic Courier', 'International Shipping', 'Local Document Delivery'],
  repairs_maintenance: ['IT Hardware Repairs', 'Furniture Maintenance', 'Office Equipment Overhaul'],
  miscellaneous: ['Bank Charges', 'Government / Filing Fees', 'General Miscellaneous'],
};

export const COST_CENTERS = [
  'CC-01: Engineering & Technology',
  'CC-02: Human Resources & Admin',
  'CC-03: Sales & Business Development',
  'CC-04: Marketing & Growth',
  'CC-05: Product & Design',
  'CC-06: Operations & Support',
  'CC-07: Finance & Legal',
];

export const CLIENT_PROJECTS = [
  'Internal / Corporate Operations',
  'Project Alpha (FinTech Client)',
  'EMS Shekru Web App',
  'Client Portal Migration',
  'Enterprise CRM Implementation',
  'Cloud Infrastructure Modernization',
  'Client Onboarding - Q4 Initiative',
];

export const PAYMENT_MODES = [
  'Corporate Card',
  'Personal Card (Reimbursement)',
  'UPI / QR Code',
  'Bank Transfer (NEFT/RTGS)',
  'Cash',
];

export const getCategoryLabel = (catValue: string): string => {
  if (!catValue) return '';
  const found = EXPENSE_CATEGORIES.find(
    (c) => c.value.toLowerCase() === catValue.toLowerCase() || c.label.toLowerCase() === catValue.toLowerCase()
  );
  return found ? found.label : catValue;
};

export interface ExpenseItem {
  id: number;
  date: string;
  employee: string;
  category: ExpenseCategory | string;
  description: string;
  amount: number;
  status: 'Approved' | 'Pending' | 'Rejected';
  title?: string;
  paymentMethod?: string;
  receiptName?: string;
  documents?: ExpenseDocumentResponse[];
  createdAt?: string;
  expenseDate?: string;
  subCategory?: string | null;
  vendorId?: number | null;
  vendorName?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  gstNumber?: string | null;
  gstAmount?: number | string | null;
  costCenter?: string | null;
  projectClient?: string | null;
  role?: string;
  department?: string;
  employeeId?: string;
  approvedAmount?: number | string;
  rejectionReason?: string;
}

/**
 * Helper to determine if an expense transaction date is on or after 19 November 2026.
 * All transactions before 19 November 2026 must be hidden from the Transactions list.
 */
export const isExpenseOnOrAfter19Nov2026 = (item: { expenseDate?: string; date?: string; createdAt?: string }): boolean => {
  if (!item) return false;

  // 1. Try actual API expense date / ISO date field
  const candidateDates = [item.expenseDate, item.date, item.createdAt];
  for (const rawDate of candidateDates) {
    if (!rawDate || typeof rawDate !== 'string') continue;
    const trimmed = rawDate.trim();
    if (!trimmed) continue;

    // Direct check for YYYY-MM-DD
    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) {
      const year = parseInt(isoMatch[1], 10);
      const month = parseInt(isoMatch[2], 10);
      const day = parseInt(isoMatch[3], 10);
      if (year > 2026) return true;
      if (year < 2026) return false;
      if (month > 11) return true;
      if (month < 11) return false;
      return day >= 19;
    }

    // Direct check for "DD Mon YYYY" e.g., "19 Nov 2026", "18 Nov 2026", "09 Nov 2026"
    const textMatch = trimmed.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})/);
    if (textMatch) {
      const day = parseInt(textMatch[1], 10);
      const monthStr = textMatch[2].substring(0, 3).toLowerCase();
      const year = parseInt(textMatch[3], 10);
      const monthMap: Record<string, number> = {
        jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
        jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
      };
      const month = monthMap[monthStr] || 0;
      if (year > 2026) return true;
      if (year < 2026) return false;
      if (month > 11) return true;
      if (month < 11) return false;
      return day >= 19;
    }

    // General Date parsing fallback
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) {
      const year = parsed.getFullYear();
      const month = parsed.getMonth() + 1; // 1-12
      const day = parsed.getDate();
      if (year > 2026) return true;
      if (year < 2026) return false;
      if (month > 11) return true;
      if (month < 11) return false;
      return day >= 19;
    }
  }

  return true;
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

/**
 * Extracts YYYY-MM-DD representation of an expense's actual date
 */
export const getExpenseDateYMD = (item: { expenseDate?: string; date?: string; createdAt?: string }): string | null => {
  if (!item) return null;
  return normalizeToYMD(item.expenseDate) || normalizeToYMD(item.date) || normalizeToYMD(item.createdAt);
};

/**
 * Gets today's date formatted as YYYY-MM-DD in local time
 */
export const getTodayYMD = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

/**
 * Gets date X calendar months prior to today formatted as YYYY-MM-DD
 */
export const getPastMonthsYMD = (monthsAgo: number): string => {
  const d = new Date();
  d.setMonth(d.getMonth() - monthsAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
