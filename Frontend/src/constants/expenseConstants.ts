import { ExpenseDocumentResponse } from '@/services/expensesService';
import {
  extractCalendarYMD,
  getTodayISTYMD,
  isYMDInISTMonth,
  shiftISTMonthsYMD,
} from '@/utils/istCalendar';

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
 * Intentional business cutoff preserved; dates are evaluated cleanly in Asia/Kolkata.
 */
export const isExpenseOnOrAfter19Nov2026 = (item: { expenseDate?: string; date?: string; createdAt?: string }): boolean => {
  if (!item) return false;

  const candidateDates = [item.expenseDate, item.date, item.createdAt];
  for (const rawDate of candidateDates) {
    const ymd = extractCalendarYMD(rawDate);
    if (ymd) {
      return ymd >= '2026-11-19';
    }
  }

  return true;
};

/**
 * Normalizes an expense date candidate string into YYYY-MM-DD in IST
 * without browser-local or UTC-midnight timezone shifts.
 */
export const normalizeToYMD = (rawDate: string | undefined | null): string | null => {
  return extractCalendarYMD(rawDate);
};

/**
 * Extracts YYYY-MM-DD representation of an expense's actual date
 */
export const getExpenseDateYMD = (item: { expenseDate?: string; date?: string; createdAt?: string }): string | null => {
  if (!item) return null;
  return normalizeToYMD(item.expenseDate) || normalizeToYMD(item.date) || normalizeToYMD(item.createdAt);
};

/**
 * Returns whether an expense belongs to the active Asia/Kolkata calendar month.
 */
export const isExpenseInCurrentISTMonth = (
  item: { expenseDate?: string; date?: string; createdAt?: string },
  referenceDate: Date = new Date(),
): boolean => {
  const ymd = getExpenseDateYMD(item);
  return isYMDInISTMonth(ymd, referenceDate);
};

/**
 * Gets today's date formatted as YYYY-MM-DD in Asia/Kolkata (IST)
 */
export const getTodayYMD = (): string => {
  return getTodayISTYMD();
};

/**
 * Gets date X calendar months prior to today in IST (YYYY-MM-DD), clamping month-ends safely.
 */
export const getPastMonthsYMD = (monthsAgo: number): string => {
  return shiftISTMonthsYMD(monthsAgo);
};
