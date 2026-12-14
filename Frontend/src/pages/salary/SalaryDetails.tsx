import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useAuth } from '@/contexts/AuthContext';
import { apiService } from '@/lib/api';
import { SalaryStructure, Increment } from '@/types';
import { nowIST } from '@/utils/timezone';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Pagination } from '@/components/ui/pagination';
import { useToast } from '@/hooks/use-toast';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Download,
    Send,
    Plus,
    History,
    FileText,
    CreditCard,
    Briefcase,
    Calendar,
    CalendarDays,
    Clock,
    IndianRupee,
    TrendingUp,
    AlertCircle,
    Edit,
    Eye as EyeIcon,
    EyeOff as EyeSlashIcon,
    Loader2,
    Save,
    LayoutGrid,
    CheckCircle2,
    Ban,
    ArrowLeft
} from 'lucide-react';
import SummaryCard from "@/components/ui/SummaryCard";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';

interface SalaryDetailsProps {
    userId?: string;
}

interface SalarySlipHistoryItem {
    id: string | number;
    user_id: string | number;
    month: number;
    year: number;
    gross_salary: number;
    net_salary: number;
    email_sent: boolean;
    email_sent_at?: string;
    generated_at: string;
    file_path?: string;
    payment_status?: string;
    payment_reference?: string;
    reference_number?: string;
    utr_number?: string;
    transaction_id?: string;
    ref_no?: string;
    payment_date?: string;
    paid_at?: string;
    payment_mode?: string;
    annual_ctc?: number;
    total_deductions?: number;
    leave_deduction?: number;
    working_days?: number;
    paid_days?: number;
    employee_name?: string;
    employee_id?: string;
    designation?: string;
    department?: string;
    basic_salary?: number;
    hra?: number;
    special_allowance?: number;
    medical_allowance?: number;
    conveyance_allowance?: number;
    other_allowance?: number;
    professional_tax?: number;
    pf_employee?: number;
    other_deduction?: number;
    optional_deduction_1_label?: string;
    optional_deduction_1_amount?: number;
    optional_deduction_2_label?: string;
    optional_deduction_2_amount?: number;
    optional_deduction_3_label?: string;
    optional_deduction_3_amount?: number;
    optional_deduction_4_label?: string;
    optional_deduction_4_amount?: number;
    earnings?: Array<{ name?: string; label?: string; amount?: number }>;
    deductions?: Array<{ name?: string; label?: string; amount?: number }>;
    [key: string]: unknown;
}

interface EmployeeProfileSummary {
    id?: string | number;
    employee_id?: string;
    employeeId?: string;
    name?: string;
    email?: string;
    designation?: string;
    department?: string;
    role?: string;
    phone?: string;
}

interface SalarySlipViewDetail {
    slip: SalarySlipHistoryItem;
    salaryDetails: SalaryStructure | null;
    rawSalaryDetails: Record<string, unknown> | null;
}

const SalaryDetails: React.FC<SalaryDetailsProps> = ({ userId: propUserId }) => {
    const { id } = useParams<{ id: string }>();
    const navigate = useNavigate();
    const location = useLocation();
    const { user } = useAuth();
    const { toast } = useToast();

    // Use prop if available, otherwise param, otherwise current user (fallback)
    const targetUserId = propUserId || id || user?.id;

    const [salaryData, setSalaryData] = useState<SalaryStructure | null>(null);
    const [increments, setIncrements] = useState<Increment[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [isSalarySlipSending, setIsSalarySlipSending] = useState(false);
    const [userName, setUserName] = useState<string | null>(null);
    const [userEmail, setUserEmail] = useState<string | null>(null);
    const [employeeProfile, setEmployeeProfile] = useState<EmployeeProfileSummary | null>(null);
    const [showIncrementForm, setShowIncrementForm] = useState(false);
    const [isCreatingIncrement, setIsCreatingIncrement] = useState(false);
    const [salarySlipHistory, setSalarySlipHistory] = useState<SalarySlipHistoryItem[]>([]);
    const [currentYearSlips, setCurrentYearSlips] = useState<SalarySlipHistoryItem[]>([]);
    const [isLoadingHistory, setIsLoadingHistory] = useState(false);
    const [viewingSlipDetail, setViewingSlipDetail] = useState<SalarySlipViewDetail | null>(null);
    const [isLoadingSlipDetail, setIsLoadingSlipDetail] = useState(false);
    const [isOfferLetterDialogOpen, setIsOfferLetterDialogOpen] = useState(false);
    const [offerLetterForm, setOfferLetterForm] = useState({
        letter_date: '',
        joining_date: '',
    });
    const [isDownloadingOfferLetter, setIsDownloadingOfferLetter] = useState(false);
    const [selectedIncrementDetail, setSelectedIncrementDetail] = useState<Increment | null>(null);
    const [isViewingIncrement, setIsViewingIncrement] = useState(false);
    const [isLoadingIncrementDetail, setIsLoadingIncrementDetail] = useState(false);
    const [isVerified, setIsVerified] = useState<boolean | null>(null);

    const userRole = user?.role?.toLowerCase();
    // HR viewing their own salary should behave like a regular employee/manager (no HR admin controls)
    const isSelf = String(targetUserId) === String(user?.id);
    const isAdminOrHr = userRole === 'admin' || (userRole === 'hr' && !isSelf);
    const isOwner = isSelf;
    const canViewAll = isAdminOrHr;

    const canEdit = userRole === 'admin' || (userRole === 'hr' && !isSelf);

    const [showSensitive, setShowSensitive] = useState(false);
    const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
    const [selectedMonth, setSelectedMonth] = useState<string>("all");
    const [isAnnexureSending, setIsAnnexureSending] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);

    const [isGenerateSlipDialogOpen, setIsGenerateSlipDialogOpen] = useState(false);
    const [generateSlipForm, setGenerateSlipForm] = useState({
        optional_deduction_1_label: '',
        optional_deduction_1_amount: '',
        optional_deduction_2_label: '',
        optional_deduction_2_amount: '',
        optional_deduction_3_label: '',
        optional_deduction_3_amount: '',
        optional_deduction_4_label: '',
        optional_deduction_4_amount: '',
        manual_leave_days: '',
    });

    // Send Salary Slip via Email dialog state
    const [isSendSlipDialogOpen, setIsSendSlipDialogOpen] = useState(false);
    const [sendSlipTarget, setSendSlipTarget] = useState<{ month: number; year: number } | null>(null);
    const [sendSlipForm, setSendSlipForm] = useState({
        optional_deduction_1_label: '',
        optional_deduction_1_amount: '',
        optional_deduction_2_label: '',
        optional_deduction_2_amount: '',
        optional_deduction_3_label: '',
        optional_deduction_3_amount: '',
        optional_deduction_4_label: '',
        optional_deduction_4_amount: '',
        manual_leave_days: '',
    });

    // Pagination states
    const [growthPage, setGrowthPage] = useState(1);
    const growthPerPage = 5;
    const [archivePage, setArchivePage] = useState(1);
    const archivePerPage = 10;

    const currentCalendarNow = nowIST();
    const currentCalendarMonth = currentCalendarNow.getMonth() + 1;
    const currentCalendarYear = currentCalendarNow.getFullYear();

    const currentMonthSlip = React.useMemo(() => {
        const matching = currentYearSlips.filter(
            (slip) =>
                Number(slip.month) === currentCalendarMonth &&
                Number(slip.year) === currentCalendarYear
        );
        if (matching.length === 0) return null;
        return matching.reduce((latest, slip) =>
            new Date(slip.generated_at).getTime() > new Date(latest.generated_at).getTime()
                ? slip
                : latest
        );
    }, [currentYearSlips, currentCalendarMonth, currentCalendarYear]);

    const currentMonthNetSelection = currentMonthSlip?.net_salary ?? 0;

    const sortedIncrements = React.useMemo(() => {
        return [...increments].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    }, [increments]);

    const uniqueArchiveSlips = React.useMemo(() => {
        return Array.from(
            salarySlipHistory
                .filter(slip => selectedMonth === "all" || slip.month.toString() === selectedMonth)
                .reduce((acc, slip) => {
                    const key = `${slip.year}-${slip.month}`;
                    if (!acc.has(key) || new Date(slip.generated_at).getTime() > new Date(acc.get(key)!.generated_at).getTime()) {
                        acc.set(key, slip);
                    }
                    return acc;
                }, new Map<string, SalarySlipHistoryItem>()).values()
        ).sort((a, b) => {
            if (b.year !== a.year) return b.year - a.year;
            return b.month - a.month;
        });
    }, [salarySlipHistory, selectedMonth]);

    const months = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
    ];

    // Increment form schema
    const incrementSchema = z.object({
        incrementAmount: z.number().min(0, 'Amount must be positive'),
        incrementPercentage: z.number().min(0, 'Percentage must be positive'),
        newCtc: z.number().min(1, 'New CTC must be valid'),
        variablePayType: z.enum(['none', 'percentage', 'fixed']),
        variablePayValue: z.number().min(0).default(0),
        effectiveDate: z.string().min(1, 'Date is required'),
        reason: z.string().min(3, 'Reason is required'),
    });

    type IncrementFormValues = z.infer<typeof incrementSchema>;

    const incrementForm = useForm<IncrementFormValues>({
        resolver: zodResolver(incrementSchema),
        defaultValues: {
            incrementAmount: 0,
            incrementPercentage: 0,
            newCtc: 0,
            variablePayType: 'none',
            variablePayValue: 0,
            effectiveDate: new Date().toISOString().split('T')[0],
            reason: '',
        }
    });

    // Reset form when salary data loads or form opens
    useEffect(() => {
        if (salaryData) {
            incrementForm.reset({
                incrementAmount: 0,
                incrementPercentage: 0,
                newCtc: salaryData.annualCtc || 0,
                variablePayType: salaryData.variablePayType || 'none',
                variablePayValue: salaryData.variablePayValue || 0,
                effectiveDate: new Date().toISOString().split('T')[0],
                reason: '',
            });
        }
    }, [salaryData, showIncrementForm]);

    // Auto-calculate increment logic
    const watchAmount = incrementForm.watch('incrementAmount');
    const watchPercent = incrementForm.watch('incrementPercentage');
    const watchNewCtc = incrementForm.watch('newCtc');
    const currentCtc = salaryData?.annualCtc || 0;

    const handleAmountChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = parseFloat(e.target.value) || 0;
        incrementForm.setValue('incrementAmount', val);
        if (currentCtc > 0) {
            const pct = parseFloat(((val / currentCtc) * 100).toFixed(2));
            incrementForm.setValue('incrementPercentage', pct);
            incrementForm.setValue('newCtc', currentCtc + val);
        }
    };

    const handlePercentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = parseFloat(e.target.value) || 0;
        incrementForm.setValue('incrementPercentage', val);
        if (currentCtc > 0) {
            const amt = Math.round((currentCtc * val) / 100);
            incrementForm.setValue('incrementAmount', amt);
            incrementForm.setValue('newCtc', currentCtc + amt);
        }
    };

    const handleNewCtcChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = parseFloat(e.target.value) || 0;
        incrementForm.setValue('newCtc', val);
        if (currentCtc > 0) {
            const diff = val - currentCtc;
            incrementForm.setValue('incrementAmount', diff);
            const pct = parseFloat(((diff / currentCtc) * 100).toFixed(2));
            incrementForm.setValue('incrementPercentage', pct);
        }
    };

    const handleCreateIncrement = async (data: IncrementFormValues) => {
        if (!targetUserId || !salaryData) {
            toast({ title: "Error", description: "Incomplete data to process increment.", variant: "destructive" });
            return;
        }

        try {
            setIsCreatingIncrement(true);

            // 1. Create increment record (Admin/HR Only)
            const response = await apiService.createIncrement({
                userId: targetUserId,
                previousSalary: currentCtc,
                incrementAmount: data.incrementAmount,
                incrementPercentage: data.incrementPercentage,
                newSalary: data.newCtc,
                effectiveDate: data.effectiveDate,
                reason: data.reason
            });

            if (response) {
                // 2. Update the main salary structure CTC
                try {
                    await apiService.updateSalaryCtc(targetUserId, {
                        annualCtc: data.newCtc,
                        variablePayType: data.variablePayType,
                        variablePayValue: data.variablePayValue
                    });
                } catch (updateError) {
                    console.error("Increment created but CTC update failed:", updateError);
                    // We don't throw here as the increment record is already created
                    toast({
                        title: "Notice",
                        description: "Increment recorded, but primary CTC update failed. Please update manually.",
                        variant: "warning"
                    });
                }

                // Reload increments data
                loadIncrements();

                // Reload salary details to update stat cards
                loadSalaryDetails();

                // Reset form and close
                incrementForm.reset();
                setShowIncrementForm(false);
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message || "Failed to create increment.", variant: "destructive" });
        } finally {
            setIsCreatingIncrement(false);
        }
    };
    const [activeTab, setActiveTab] = useState(canViewAll ? "breakdown" : "documents");
    const [isBankEditDialogOpen, setIsBankEditDialogOpen] = useState(false);
    const [isUpdatingBank, setIsUpdatingBank] = useState(false);
    const [bankForm, setBankForm] = useState<any>({
        uan_number: '',
        bank_name: '',
        bank_account: '',
        ifsc_code: '',
        working_days_per_month: '',
        payment_mode: 'Bank Transfer',
        pf_no: '',
        variable_pay_type: 'none',
        variable_pay_value: 0,
    });



    const loadSalaryDetails = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            if (!targetUserId || targetUserId === 'undefined') {
                setError('No valid user ID provided');
                setLoading(false);
                return;
            }

            let data;
            if (selectedMonth && selectedMonth !== 'all') {
                data = await apiService.getSalaryDetails(targetUserId, parseInt(selectedMonth), selectedYear);
            } else {
                data = await apiService.getSalaryDetails(targetUserId);
            }

            if (!data) {
                setSalaryData(null);
                setError('No salary record found for this employee');
                setLoading(false);
                return;
            }

            // NO frontend calculations — map raw API fields 1:1.
            // All salary values are authoritative from the backend.
            const mappedSalary: SalaryStructure = {
                id: data.id || `sal_${targetUserId}`,
                userId: String(data.user_id || data.userId || targetUserId),

                // Annual CTC  → display_ctc_annual
                annualCtc: data.display_ctc_annual ?? data.package_ctc_annual ?? data.annualCtc ?? 0,

                variablePayType: data.variable_pay_type || data.variablePayType || 'none',
                variablePayValue: data.variable_pay_value ?? data.variablePayValue ?? 0,

                // Bank / payment info
                paymentMode: data.payment_mode || data.paymentMode || 'bank_transfer',
                bankName: data.bank_name || data.bankName || '',
                accountNumber: data.bank_account || data.accountNumber || '',
                ifscCode: data.ifsc_code || data.ifscCode || '',
                panNumber: data.pan_number || data.panNumber || '',
                uanNumber: data.uan_number || data.uanNumber || '',
                pfNumber: data.pf_no || data.pfNumber || '',
                workingDays: data.working_days_per_month ?? data.workingDays ?? 26,

                // Monthly earnings — annual / 12 (breakdown display only)
                monthlyBasic: (data.basic_annual ?? 0) / 12,
                hra: (data.hra_annual ?? 0) / 12,
                specialAllowance: (data.special_allowance_annual ?? 0) / 12,
                medicalAllowance: (data.medical_allowance_annual ?? 0) / 12,
                conveyanceAllowance: (data.conveyance_annual ?? 0) / 12,
                otherAllowance: (data.other_allowance_annual ?? 0) / 12,

                // Monthly deductions — straight from backend
                pfEmployee: (data.pf_annual ?? 0) / 12,
                pfEmployer: (data.pf_annual ?? 0) / 12,
                professionalTax: data.monthly_professional_tax ?? 0,
                otherDeduction: (data.other_deduction_annual ?? 0) / 12,
                variablePay: data.variable_pay ?? 0,

                // Totals — all from backend, no recalculation
                monthlyGross: data.display_monthly_ctc ?? data.monthly_ctc ?? 0,
                monthlyDeductions: data.total_deductions_annual != null ? data.total_deductions_annual / 12 : 0,
                monthlyInHand: data.monthly_in_hand ?? 0,

                effectiveDate: data.created_at || '',
                createdAt: data.created_at || '',
                updatedAt: data.updated_at || '',
                is_active: data.is_active ?? true,
            };

            const userData = await apiService.getEmployeeWithPAN(targetUserId);
            if (userData) {
                setEmployeeProfile(userData);
                if (userData.name) {
                    setUserName(userData.name);
                    setUserEmail(userData.email);
                    console.log('User details loaded:', { name: userData.name, email: userData.email, pan: userData.pan_card });
                }
            }

            setSalaryData(mappedSalary);
        } catch (err: any) {
            console.error("Error loading salary details", err);
            if (err.message?.includes('404') || err.message?.includes('not found')) {
                setError('No salary record found for this employee');
            } else if (err.message?.includes('401') || err.message?.includes('403')) {
                setError('You do not have permission to view this salary information');
            } else if (err.message?.includes('NetworkError') || err.message?.includes('fetch')) {
                setError('Unable to connect to the server. Please check your internet connection.');
            } else {
                setError(err.message || 'Failed to load salary details. Please try again.');
            }
            setSalaryData(null);
        } finally {
            setLoading(false);
        }
    }, [targetUserId, selectedMonth, selectedYear]);

    const loadUserDetails = useCallback(async () => {
        try {
            if (!targetUserId || targetUserId === 'undefined') {
                return;
            }
            const userData = await apiService.getEmployeeWithPAN(targetUserId);
            if (userData) {
                setEmployeeProfile(userData);
                if (userData.name) {
                    setUserName(userData.name);
                    setUserEmail(userData.email);
                    setIsVerified(userData.is_verified ?? null);
                    console.log('User details loaded:', { name: userData.name, email: userData.email, pan: userData.pan_card, verified: userData.is_verified });
                }
            }
        } catch (err: any) {
            console.error("Failed to load user details", err);
            // Don't set error for user name loading failure as it's not critical
        }
    }, [targetUserId]);

    const loadIncrements = useCallback(async () => {
        try {
            const data = await apiService.getIncrements(targetUserId!);
            setIncrements(data || []);
        } catch (error: any) {
            // Silently ignore 404 (no salary / employee not found) and 500 errors —
            // these are expected when the admin/user has no salary record yet.
            const msg = error?.message || '';
            const isExpected = msg.includes('404') || msg.includes('not found') ||
                msg.includes('Not Found') || msg.includes('500') ||
                msg.includes('Internal Server Error');
            if (!isExpected) {
                console.error("Failed to load increments", error);
                toast({
                    title: "Error",
                    description: "Failed to load increment history.",
                    variant: "destructive"
                });
            }
            setIncrements([]);
        }
    }, [targetUserId, toast]);

    const loadSalarySlipHistory = useCallback(async () => {
        try {
            setIsLoadingHistory(true);
            const data = await apiService.getSalarySlipHistory(targetUserId!, selectedYear);
            const history: SalarySlipHistoryItem[] = data?.history || [];
            setSalarySlipHistory(history);
            if (selectedYear === currentCalendarYear) {
                setCurrentYearSlips(history);
            }
        } catch (error: any) {
            // Silently ignore 404 (no employee / no salary record) — expected for users
            // without a salary record. Only surface unexpected errors to the user.
            const msg = error?.message || '';
            const isExpected = msg.includes('404') || msg.includes('not found') ||
                msg.includes('Not Found') || msg.includes('Employee not found');
            if (!isExpected) {
                console.error('Failed to load salary slip history:', error);
                toast({
                    title: 'Error',
                    description: 'Failed to load salary slip history.',
                    variant: 'destructive'
                });
            }
            setSalarySlipHistory([]);
            if (selectedYear === currentCalendarYear) {
                setCurrentYearSlips([]);
            }
        } finally {
            setIsLoadingHistory(false);
        }
    }, [targetUserId, selectedYear, currentCalendarYear, toast]);

    // Ensure current-year salary slip data is available even when browsing another year in the archive
    useEffect(() => {
        setCurrentYearSlips([]);
        if (!targetUserId || selectedYear === currentCalendarYear) return;
        let cancelled = false;
        apiService
            .getSalarySlipHistory(targetUserId, currentCalendarYear)
            .then((data) => {
                if (!cancelled) {
                    setCurrentYearSlips(data?.history || []);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setCurrentYearSlips([]);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [targetUserId, currentCalendarYear, selectedYear]);

    // Load salary slip history when year changes
    useEffect(() => {
        if (targetUserId) {
            loadSalarySlipHistory();
        }
    }, [selectedYear, targetUserId, loadSalarySlipHistory]);

    // Refresh data when user navigates back from edit page
    useEffect(() => {
        if (targetUserId && location.key) {
            // Check if we have a location.key (indicates navigation)
            // This helps refresh data when user comes back from edit page
            const refreshTimer = setTimeout(() => {
                loadSalaryDetails();
                if (isAdminOrHr || isOwner) {
                    loadIncrements();
                }
            }, 100); // Small delay to ensure backend has processed updates

            return () => clearTimeout(refreshTimer);
        }
    }, [location.key, targetUserId, loadSalaryDetails, loadIncrements, isAdminOrHr, isOwner]);

    useEffect(() => {
        if (targetUserId) {
            loadSalaryDetails();
            loadUserDetails();
            loadSalarySlipHistory();
            if (isAdminOrHr || isOwner) {
                loadIncrements();
            }
        }
    }, [targetUserId, selectedMonth, loadSalaryDetails, loadUserDetails, loadSalarySlipHistory, loadIncrements, isAdminOrHr, isOwner]);


    const openBankEditDialog = () => {
        if (salaryData) {
            // Map payment mode to Title Case for the select input
            let mode = 'Bank Transfer';
            if (salaryData.paymentMode) {
                const lower = salaryData.paymentMode.toLowerCase();
                if (lower.includes('cash')) mode = 'Cash';
                else if (lower.includes('cheque')) mode = 'Cheque';
            }

            setBankForm({
                uan_number: salaryData.uanNumber || '',
                bank_name: salaryData.bankName || '',
                bank_account: salaryData.accountNumber || '',
                ifsc_code: salaryData.ifscCode || '',
                working_days_per_month: salaryData.workingDays || '',
                payment_mode: mode,
                pf_no: salaryData.pfNumber || '',
                variable_pay_type: salaryData.variablePayType || 'none',
                variable_pay_value: salaryData.variablePayValue || salaryData.variablePay || 0,
            });
        }
        setIsBankEditDialogOpen(true);
    };

    const handleUpdateBankDetails = async () => {
        try {
            setIsUpdatingBank(true);

            const payload: any = {
                user_id: parseInt(targetUserId!),
                bank_name: bankForm.bank_name?.trim() || null,
                bank_account: bankForm.bank_account?.trim() || null,
                ifsc_code: bankForm.ifsc_code?.trim() || null,
                working_days_per_month: bankForm.working_days_per_month === '' ? null : Number(bankForm.working_days_per_month),
                uan_number: bankForm.uan_number?.trim() || null,
                pf_no: bankForm.pf_no?.trim() || null,
                payment_mode: bankForm.payment_mode || null,
                variable_pay_type: bankForm.variable_pay_type || 'none',
                variable_pay_value: bankForm.variable_pay_type !== 'none' ? Number(bankForm.variable_pay_value) : 0,
            };

            const response = await apiService.updateBankDetails(targetUserId!, payload);

            if (response) {
                // Update local state with response data
                setSalaryData(prev => prev ? {
                    ...prev,
                    uanNumber: response.uan_number ?? bankForm.uan_number,
                    bankName: response.bank_name ?? bankForm.bank_name,
                    accountNumber: response.bank_account ?? bankForm.bank_account,
                    ifscCode: response.ifsc_code ?? bankForm.ifsc_code,
                    workingDays: response.working_days_per_month ?? bankForm.working_days_per_month,
                    paymentMode: response.payment_mode?.toLowerCase().replace(' ', '_') ?? bankForm.payment_mode.toLowerCase().replace(' ', '_'),
                    pfNumber: response.pf_no ?? bankForm.pf_no,
                    variablePayType: bankForm.variable_pay_type,
                    variablePayValue: bankForm.variable_pay_type !== 'none' ? Number(bankForm.variable_pay_value) : 0,
                    variablePay: response.variable_pay ?? (bankForm.variable_pay_type !== 'none' ? Number(bankForm.variable_pay_value) : 0),
                    // Recalculate monthly values from updated annual/config values
                    otherDeduction: (response.other_deduction_annual !== undefined ? response.other_deduction_annual : (prev.otherDeduction * 12)) / 12,
                    pfEmployee: (response.pf_annual !== undefined ? response.pf_annual : (prev.pfEmployee * 12)) / 12,
                    pfEmployer: (response.pf_annual !== undefined ? response.pf_annual : (prev.pfEmployer * 12)) / 12,
                } : null);

                toast({
                    title: "Success",
                    description: "Bank & statutory details updated successfully.",
                    variant: "success"
                });

                setIsBankEditDialogOpen(false);
            }
        } catch (error: any) {
            console.error("Failed to update bank details:", error);
            toast({
                title: "Error",
                description: error.message || "Failed to update bank details.",
                variant: "destructive"
            });
        } finally {
            setIsUpdatingBank(false);
        }
    };



    const toggleSensitive = () => setShowSensitive(!showSensitive);

    const maskData = (value: string | undefined, visibleChars = 4) => {
        if (!value) return 'N/A';
        if (showSensitive) return value;
        const len = value.length;
        if (len <= visibleChars) return value;
        return '*'.repeat(len - visibleChars) + value.slice(-visibleChars);
    };

    const handleViewSlip = async (slip: SalarySlipHistoryItem) => {
        setViewingSlipDetail({
            slip,
            salaryDetails: salaryData,
            rawSalaryDetails: (salaryData as unknown as Record<string, unknown>) || null,
        });

        if (!targetUserId) return;
        setIsLoadingSlipDetail(true);
        try {
            const [monthSalaryRes, empRes] = await Promise.all([
                apiService
                    .getSalaryDetails(targetUserId, slip.month, slip.year)
                    .catch(() => null),
                employeeProfile
                    ? Promise.resolve(employeeProfile)
                    : apiService.getEmployeeWithPAN(targetUserId).catch(() => null),
            ]);

            if (empRes && !employeeProfile) {
                setEmployeeProfile(empRes);
            }

            if (monthSalaryRes && typeof monthSalaryRes === 'object') {
                const mappedMonthSalary: SalaryStructure = {
                    ...(salaryData || ({} as SalaryStructure)),
                    id: monthSalaryRes.id || salaryData?.id || `sal_${targetUserId}`,
                    userId: String(monthSalaryRes.user_id || monthSalaryRes.userId || targetUserId),
                    annualCtc: monthSalaryRes.display_ctc_annual ?? monthSalaryRes.package_ctc_annual ?? monthSalaryRes.annualCtc ?? salaryData?.annualCtc ?? 0,
                    variablePayType: monthSalaryRes.variable_pay_type || monthSalaryRes.variablePayType || salaryData?.variablePayType || 'none',
                    variablePayValue: monthSalaryRes.variable_pay_value ?? monthSalaryRes.variablePayValue ?? salaryData?.variablePayValue ?? 0,
                    paymentMode: monthSalaryRes.payment_mode || monthSalaryRes.paymentMode || salaryData?.paymentMode || 'bank_transfer',
                    bankName: monthSalaryRes.bank_name || monthSalaryRes.bankName || salaryData?.bankName || '',
                    accountNumber: monthSalaryRes.bank_account || monthSalaryRes.accountNumber || salaryData?.accountNumber || '',
                    ifscCode: monthSalaryRes.ifsc_code || monthSalaryRes.ifscCode || salaryData?.ifscCode || '',
                    panNumber: monthSalaryRes.pan_number || monthSalaryRes.panNumber || salaryData?.panNumber || '',
                    uanNumber: monthSalaryRes.uan_number || monthSalaryRes.uanNumber || salaryData?.uanNumber || '',
                    pfNumber: monthSalaryRes.pf_no || monthSalaryRes.pfNumber || salaryData?.pfNumber || '',
                    workingDays: monthSalaryRes.working_days_per_month ?? monthSalaryRes.workingDays ?? salaryData?.workingDays ?? 26,
                    monthlyBasic: monthSalaryRes.monthlyBasic ?? ((monthSalaryRes.basic_annual ?? 0) / 12),
                    hra: monthSalaryRes.hra ?? ((monthSalaryRes.hra_annual ?? 0) / 12),
                    specialAllowance: monthSalaryRes.specialAllowance ?? ((monthSalaryRes.special_allowance_annual ?? 0) / 12),
                    medicalAllowance: monthSalaryRes.medicalAllowance ?? ((monthSalaryRes.medical_allowance_annual ?? 0) / 12),
                    conveyanceAllowance: monthSalaryRes.conveyanceAllowance ?? ((monthSalaryRes.conveyance_annual ?? 0) / 12),
                    otherAllowance: monthSalaryRes.otherAllowance ?? ((monthSalaryRes.other_allowance_annual ?? 0) / 12),
                    pfEmployee: monthSalaryRes.pfEmployee ?? ((monthSalaryRes.pf_annual ?? 0) / 12),
                    pfEmployer: monthSalaryRes.pfEmployer ?? ((monthSalaryRes.pf_annual ?? 0) / 12),
                    professionalTax: monthSalaryRes.professionalTax ?? monthSalaryRes.monthly_professional_tax ?? 0,
                    otherDeduction: monthSalaryRes.otherDeduction ?? ((monthSalaryRes.other_deduction_annual ?? 0) / 12),
                    variablePay: monthSalaryRes.variable_pay ?? monthSalaryRes.variablePay ?? 0,
                    monthlyGross: monthSalaryRes.display_monthly_ctc ?? monthSalaryRes.monthly_ctc ?? monthSalaryRes.monthlyGross ?? 0,
                    monthlyDeductions: monthSalaryRes.total_deductions_annual != null
                        ? monthSalaryRes.total_deductions_annual / 12
                        : (monthSalaryRes.monthlyDeductions ?? 0),
                    monthlyInHand: monthSalaryRes.monthly_in_hand ?? monthSalaryRes.monthlyInHand ?? 0,
                    effectiveDate: monthSalaryRes.created_at || salaryData?.effectiveDate || '',
                    createdAt: monthSalaryRes.created_at || salaryData?.createdAt || '',
                    updatedAt: monthSalaryRes.updated_at || salaryData?.updatedAt || '',
                    is_active: monthSalaryRes.is_active ?? salaryData?.is_active ?? true,
                };

                setViewingSlipDetail({
                    slip,
                    salaryDetails: mappedMonthSalary,
                    rawSalaryDetails: monthSalaryRes as Record<string, unknown>,
                });
            }
        } finally {
            setIsLoadingSlipDetail(false);
        }
    };

    const handleDownloadSlip = async (month: number, year: number) => {
        try {
            toast({ title: 'Preparing Download', description: 'Generating salary slip PDF...', variant: 'default' });
            const blob = await apiService.downloadSalarySlip(targetUserId!, month, year);

            // Create download link
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Salary_Slip_${month}_${year}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            toast({ title: 'Success', description: `Salary slip for ${months[month - 1]} ${year} downloaded successfully.`, variant: 'success' });
        } catch (err: any) {
            toast({
                title: 'Download Failed',
                description: err.message || 'Failed to download salary slip.',
                variant: 'destructive',
            });
        }
    };

    const handleOpenSendSlip = async (month: number, year: number) => {
        if (isVerified === false) {
            toast({
                title: "Email Not Verified",
                description: "Cannot send salary slip. The employee's email must be verified first.",
                variant: "destructive"
            });
            return;
        }
        // Directly send without showing any form dialog
        try {
            setIsSalarySlipSending(true);
            const response = await apiService.sendSalarySlip(targetUserId!, month, year);
            // Accept any non-error response — some backends return {message:...} without a `success` boolean
            if (response !== null && response !== undefined) {
                toast({
                    title: 'Sent Successfully',
                    description: response.message || `Salary slip for ${months[month - 1]} ${year} sent to ${userEmail || 'employee'}.`,
                    variant: 'success'
                });
                loadSalarySlipHistory();
            } else {
                throw new Error('Failed to send salary slip — empty response.');
            }
        } catch (err: any) {
            toast({
                title: 'Send Failed',
                description: err.message || 'Failed to send salary slip via email.',
                variant: 'destructive'
            });
        } finally {
            setIsSalarySlipSending(false);
        }
    };

    // Kept as no-op — dialog is removed; send happens directly via handleOpenSendSlip
    const handleSendSlip = async () => { };

    const handleOpenGenerateSlip = () => {
        if (selectedMonth === 'all') {
            toast({
                title: "Selection Required",
                description: "Please select a specific month to generate the slip.",
                variant: "destructive"
            });
            return;
        }
        setGenerateSlipForm({
            optional_deduction_1_label: '',
            optional_deduction_1_amount: '',
            optional_deduction_2_label: '',
            optional_deduction_2_amount: '',
            optional_deduction_3_label: '',
            optional_deduction_3_amount: '',
            optional_deduction_4_label: '',
            optional_deduction_4_amount: '',
            manual_leave_days: '',
        });
        setIsGenerateSlipDialogOpen(true);
    };

    const handleGenerateSlipAction = async (action: 'preview' | 'download') => {
        try {
            setIsGenerating(true);
            const month = parseInt(selectedMonth);

            const options = {
                optional_deduction_1_label: generateSlipForm.optional_deduction_1_label || undefined,
                optional_deduction_1_amount: generateSlipForm.optional_deduction_1_amount ? Number(generateSlipForm.optional_deduction_1_amount) : undefined,
                optional_deduction_2_label: generateSlipForm.optional_deduction_2_label || undefined,
                optional_deduction_2_amount: generateSlipForm.optional_deduction_2_amount ? Number(generateSlipForm.optional_deduction_2_amount) : undefined,
                optional_deduction_3_label: generateSlipForm.optional_deduction_3_label || undefined,
                optional_deduction_3_amount: generateSlipForm.optional_deduction_3_amount ? Number(generateSlipForm.optional_deduction_3_amount) : undefined,
                optional_deduction_4_label: generateSlipForm.optional_deduction_4_label || undefined,
                optional_deduction_4_amount: generateSlipForm.optional_deduction_4_amount ? Number(generateSlipForm.optional_deduction_4_amount) : undefined,
                manual_leave_days: generateSlipForm.manual_leave_days ? Number(generateSlipForm.manual_leave_days) : undefined,
                inline: action === 'preview',
                preview: action === 'preview'
            };

            toast({ title: action === 'preview' ? 'Generating Preview' : 'Generating Slip', description: 'Preparing PDF...', variant: 'default' });

            const blob = await apiService.downloadSalarySlip(targetUserId!, month, selectedYear, options);
            const url = window.URL.createObjectURL(blob);

            if (action === 'preview') {
                window.open(url, '_blank');
                toast({ title: 'Success', description: 'Preview opened in a new tab.', variant: 'success' });
            } else {
                const a = document.createElement('a');
                a.href = url;
                a.download = `Salary_Slip_${months[month - 1]}_${selectedYear}.pdf`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                window.URL.revokeObjectURL(url);
                toast({ title: 'Success', description: 'Salary slip generated and downloaded.', variant: 'success' });
                setIsGenerateSlipDialogOpen(false);
                loadSalarySlipHistory();
            }
        } catch (err: any) {
            toast({
                title: "Generation Failed",
                description: err.message || "Failed to generate salary slip.",
                variant: "destructive"
            });
        } finally {
            setIsGenerating(false);
        }
    };

    const handleSendSlipFromDialog = async () => {
        if (isVerified === false) {
            toast({
                title: "Email Not Verified",
                description: "Cannot send salary slip. The employee's email must be verified first.",
                variant: "destructive"
            });
            return;
        }
        const month = parseInt(selectedMonth);
        try {
            setIsSalarySlipSending(true);
            const options: Record<string, any> = {};
            if (generateSlipForm.optional_deduction_1_label) options.optional_deduction_1_label = generateSlipForm.optional_deduction_1_label;
            if (generateSlipForm.optional_deduction_1_amount) options.optional_deduction_1_amount = Number(generateSlipForm.optional_deduction_1_amount);
            if (generateSlipForm.optional_deduction_2_label) options.optional_deduction_2_label = generateSlipForm.optional_deduction_2_label;
            if (generateSlipForm.optional_deduction_2_amount) options.optional_deduction_2_amount = Number(generateSlipForm.optional_deduction_2_amount);
            if (generateSlipForm.optional_deduction_3_label) options.optional_deduction_3_label = generateSlipForm.optional_deduction_3_label;
            if (generateSlipForm.optional_deduction_3_amount) options.optional_deduction_3_amount = Number(generateSlipForm.optional_deduction_3_amount);
            if (generateSlipForm.optional_deduction_4_label) options.optional_deduction_4_label = generateSlipForm.optional_deduction_4_label;
            if (generateSlipForm.optional_deduction_4_amount) options.optional_deduction_4_amount = Number(generateSlipForm.optional_deduction_4_amount);
            if (generateSlipForm.manual_leave_days) options.manual_leave_days = Number(generateSlipForm.manual_leave_days);

            const response = await apiService.sendSalarySlip(
                targetUserId!,
                month,
                selectedYear,
                Object.keys(options).length > 0 ? options : undefined
            );

            if (response !== null && response !== undefined) {
                toast({
                    title: 'Sent Successfully',
                    description: response.message || `Salary slip for ${months[month - 1]} ${selectedYear} sent to ${userEmail || 'employee'}.`,
                    variant: 'success'
                });
                setIsGenerateSlipDialogOpen(false);
                loadSalarySlipHistory();
            } else {
                throw new Error('Failed to send salary slip — empty response.');
            }
        } catch (err: any) {
            toast({
                title: 'Send Failed',
                description: err.message || 'Failed to send salary slip via email.',
                variant: 'destructive'
            });
        } finally {
            setIsSalarySlipSending(false);
        }
    };

    const handleDownloadAnnexure = async () => {
        try {
            toast({ title: 'Preparing Annexure', description: 'Generating PDF...', variant: 'default' });
            const blob = await apiService.downloadAnnexure(targetUserId!);

            // Create download link
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Salary_Annexure_${userName || 'Employee'}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            toast({ title: 'Success', description: `Salary annexure downloaded successfully.`, variant: 'success' });
        } catch (err: any) {
            toast({
                title: "Error",
                description: err.message || "Could not download annexure",
                variant: "destructive"
            });
        }
    };

    const handleSendAnnexure = async () => {
        try {
            setIsAnnexureSending(true);
            const response = await apiService.sendAnnexureEmail(targetUserId!);

            if (response?.success) {
                toast({
                    title: "Sent Successfully",
                    description: response.message || "Salary annexure sent via email successfully.",
                    variant: "success"
                });
            } else {
                throw new Error('Failed to send annexure');
            }
        } catch (err: any) {
            toast({
                title: "Error",
                description: err.message || "Failed to send annexure",
                variant: "destructive"
            });
        } finally {
            setIsAnnexureSending(false);
        }
    };

    const handleDownloadIncrementLetter = async (incrementId: string, date: string) => {
        try {
            toast({ title: 'Preparing Letter', description: 'Generating Increment Letter PDF...', variant: 'default' });
            const blob = await apiService.downloadIncrementLetter(incrementId);

            // Create download link
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Increment_Letter_${date}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            toast({ title: 'Success', description: `Increment letter downloaded successfully.`, variant: 'success' });
        } catch (err: any) {
            toast({ title: 'Error', description: err.message || 'Failed to download increment letter', variant: 'destructive' });
        }
    };

    const handleSendIncrementLetter = async (incrementId: string) => {
        try {
            toast({ title: 'Sending Letter', description: 'Sending via email...', variant: 'default' });
            const response = await apiService.sendIncrementLetter(incrementId);

            if (response?.success) {
                toast({
                    title: 'Sent Successfully',
                    description: response.message || `Increment letter sent to employee via email successfully.`,
                    variant: 'success'
                });
            } else {
                throw new Error('Failed to send increment letter');
            }
        } catch (err: any) {
            toast({ title: 'Error', description: err.message || 'Failed to send increment letter', variant: 'destructive' });
        }
    };

    const handleOpenOfferLetterDialog = () => {
        setIsOfferLetterDialogOpen(true);
        // Reset form
        setOfferLetterForm({
            letter_date: '',
            joining_date: '',
        });
    };

    const handleDownloadOfferLetter = async () => {
        // Validate form
        if (!offerLetterForm.letter_date || !offerLetterForm.joining_date) {
            toast({
                title: 'Validation Error',
                description: 'Please fill in both letter date and joining date.',
                variant: 'destructive'
            });
            return;
        }

        // Validate that joining_date >= letter_date
        const letterDate = new Date(offerLetterForm.letter_date);
        const joiningDate = new Date(offerLetterForm.joining_date);
        if (joiningDate < letterDate) {
            toast({
                title: 'Validation Error',
                description: 'Joining date must be same or later than letter date.',
                variant: 'destructive'
            });
            return;
        }

        setIsDownloadingOfferLetter(true);
        try {
            toast({ title: 'Generating Letter', description: 'Preparing PDF...', variant: 'default' });
            const blob = await apiService.downloadOfferLetter(targetUserId!, {
                letter_date: offerLetterForm.letter_date,
                joining_date: offerLetterForm.joining_date,
            });

            // Create download link
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Offer_Letter_${userName || 'Employee'}.pdf`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            toast({ title: 'Success', description: `Offer letter downloaded successfully.`, variant: 'success' });
            setIsOfferLetterDialogOpen(false);
            // Reset form
            setOfferLetterForm({
                letter_date: '',
                joining_date: '',
            });
        } catch (err: any) {
            toast({ title: 'Error', description: err.message || 'Failed to download offer letter', variant: 'destructive' });
        } finally {
            setIsDownloadingOfferLetter(false);
        }
    };

    const handleViewIncrementDetail = async (incrementId: string) => {
        try {
            setIsLoadingIncrementDetail(true);
            setIsViewingIncrement(true);
            const detail = await apiService.getIncrementById(incrementId);
            setSelectedIncrementDetail(detail);
        } catch (err: any) {
            console.error("Failed to fetch increment details", err);
            toast({
                title: "Error",
                description: "Failed to fetch detailed record.",
                variant: "destructive"
            });
            setIsViewingIncrement(false);
        } finally {
            setIsLoadingIncrementDetail(false);
        }
    };

    // displaySalaryData — pure pass-through, NO recalculations
    const displaySalaryData: SalaryStructure = React.useMemo(() => {
        const base = salaryData || {
            id: '',
            userId: targetUserId || '',
            annualCtc: 0,
            monthlyBasic: 0,
            hra: 0,
            specialAllowance: 0,
            medicalAllowance: 0,
            conveyanceAllowance: 0,
            otherAllowance: 0,
            professionalTax: 0,
            pfEmployer: 0,
            pfEmployee: 0,
            variablePayType: 'none',
            variablePayValue: 0,
            variablePay: 0,
            monthlyGross: 0,
            monthlyDeductions: 0,
            otherDeduction: 0,
            monthlyInHand: 0,
            workingDays: 26,
            paymentMode: 'bank_transfer' as const,
            bankName: '',
            accountNumber: '',
            ifscCode: '',
            panNumber: '',
            uanNumber: '',
            pfNumber: '',
            effectiveDate: new Date().toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            is_active: true
        };

        // Return salaryData exactly as-is — backend is the only source of truth
        return base;
    }, [salaryData, targetUserId]);

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('en-IN', {
            style: 'currency',
            currency: 'INR',
            maximumFractionDigits: 0
        }).format(amount);
    };

    if (loading) {
        return <div className="p-8 flex justify-center"><div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full"></div></div>;
    }

    return (
        <div className="w-full space-y-6 animate-in fade-in duration-500">
            <div className="relative overflow-hidden flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 p-8 rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-sm mt-1">
                <div className="absolute top-0 right-0 -mr-16 -mt-16 h-64 w-64 bg-emerald-500/5 rounded-full blur-3xl" />
                <div className="absolute bottom-0 left-0 -ml-16 -mb-16 h-64 w-64 bg-teal-500/5 rounded-full blur-3xl" />

                <div className="relative flex items-center gap-5">
                    {isAdminOrHr && (
                        <Button
                            variant="outline"
                            size="lg"
                            onClick={() => navigate('/salary')}
                            className="rounded-xl px-4 h-12 transition-all active:scale-95 flex items-center gap-2"
                            style={{ color: '#000000', backgroundColor: '#F3F4F6', fontSize: '14px', border: '1.5px solid #D1D5DB' }}
                        >
                            <ArrowLeft className="h-4 w-4" /> Back
                        </Button>
                    )}
                    <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-200 dark:shadow-none">
                        <FileText className="h-8 w-8 text-white" />
                    </div>
                    <div>
                        <h1 className="font-bold tracking-tight" style={{ color: '#000000', fontSize: '30px' }}>
                            {userName ? `${userName}'s Salary Details` : 'Salary Details'}
                        </h1>

                    </div>
                </div>

                {canEdit && (
                    <div className="relative flex gap-3">
                        <Button
                            variant="outline"
                            size="lg"
                            onClick={() => {
                                if (targetUserId && targetUserId !== 'undefined') {
                                    navigate(`/salary/add?userId=${targetUserId}&edit=true`);
                                }
                            }}
                            className="rounded-xl px-6 h-12 transition-all active:scale-95"
                            style={{ color: '#FFFFFF', backgroundColor: '#10B981', fontSize: '14px' }}
                        >
                            <Edit className="mr-2 h-4 w-4" /> Edit Structure
                        </Button>
                    </div>
                )}
            </div>

            {/* Salary Summary Cards - Admin/HR or Owner Only */}
            {/* All values read directly from API fields — NO frontend calculations */}
            {canViewAll && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {(() => {
                        const raw = salaryData as any;

                        // 1. Annual CTC → display_ctc_annual
                        const annualCtc = raw?.display_ctc_annual ?? raw?.annualCtc ?? 0;

                        // 2. Monthly Gross → display_monthly_ctc
                        const monthlyGross = raw?.display_monthly_ctc ?? raw?.monthlyGross ?? 0;

                        return (
                            <>
                                <SummaryCard
                                    title="Annual CTC"
                                    value={formatCurrency(annualCtc)}
                                    icon={Briefcase}
                                    iconColor="text-blue-600"
                                    iconBg="bg-blue-50"
                                />
                                <SummaryCard
                                    title="Net Selection"
                                    value={formatCurrency(currentMonthNetSelection)}
                                    icon={IndianRupee}
                                    iconColor="text-green-600"
                                    iconBg="bg-green-50"
                                />
                                <SummaryCard
                                    title="Monthly Gross"
                                    value={formatCurrency(monthlyGross)}
                                    icon={TrendingUp}
                                    iconColor="text-indigo-600"
                                    iconBg="bg-indigo-50"
                                />
                                <SummaryCard
                                    title="Payment Mode"
                                    value={(raw?.payment_mode || raw?.paymentMode || 'Bank Transfer').replace('_', ' ')}
                                    icon={CreditCard}
                                    iconColor="text-amber-600"
                                    iconBg="bg-amber-50"
                                />
                            </>
                        );
                    })()}
                </div>
            )}

            {/* Salary Slips Archive Section - Always prominent for everyone */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-12">
                    <Card className="border-2 border-[#000000] shadow-md overflow-hidden bg-white dark:bg-gray-900">
                        <CardHeader className="flex flex-col sm:flex-row items-center justify-between bg-gray-50 dark:bg-gray-900/50 border-b py-5 px-6 gap-4">
                            <div className="flex items-center gap-3">
                                <div className="h-10 w-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center">
                                    <History className="h-5 w-5 text-emerald-600" />
                                </div>
                                <div>
                                    <CardTitle className="font-bold" style={{ color: '#000000', fontSize: '16px', fontWeight: 'bold' }}>Salary Slips Archive</CardTitle>
                                    <CardDescription className="font-medium" style={{ color: '#000000', fontSize: '14px' }}>History of generated payslips and payment statuses</CardDescription>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex flex-col items-start gap-1">
                                    <Label className="uppercase font-bold text-[10px] tracking-wider opacity-70" style={{ color: '#000000', fontWeight: 'bold' }}>Year</Label>
                                    <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
                                        <SelectTrigger className="w-[85px] h-9 border-2 border-[#000000] bg-white dark:bg-gray-800 shadow-sm" style={{ color: '#000000', fontSize: '14px' }}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {[2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].map(y => (
                                                <SelectItem key={y} value={y.toString()}>{y}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="flex flex-col items-start gap-1">
                                    <Label className="uppercase font-bold text-[10px] tracking-wider opacity-70" style={{ color: '#000000', fontWeight: 'bold' }}>Month</Label>
                                    <Select value={selectedMonth} onValueChange={setSelectedMonth}>
                                        <SelectTrigger className="w-[120px] h-9 border-2 border-[#000000] bg-white dark:bg-gray-800 shadow-sm" style={{ color: '#000000', fontSize: '14px' }}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="all">All Months</SelectItem>
                                            {['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => (
                                                <SelectItem key={m} value={(i + 1).toString()}>{m}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>

                                {isAdminOrHr && !(userRole === 'hr' && isSelf) && (
                                    <Button
                                        size="default"
                                        className="h-9 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-6 shadow-sm shadow-emerald-200 dark:shadow-none transition-all active:scale-95"
                                        onClick={handleOpenGenerateSlip}
                                        disabled={selectedMonth === 'all' || isLoadingHistory || isGenerating}
                                    >
                                        {isGenerating ? (
                                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                        ) : (
                                            <Plus className="h-4 w-4 mr-2" />
                                        )}
                                        Generate Slip
                                    </Button>
                                )}
                            </div>
                        </CardHeader>
                        <CardContent className="p-0">
                            <div className="overflow-x-auto">
                                <Table>
                                    <TableHeader className="bg-gray-50/50 dark:bg-gray-900/20">
                                        <TableRow className="hover:bg-transparent">
                                            <TableHead className="uppercase tracking-wider pl-6 py-4 font-bold" style={{ color: '#000000', fontSize: '14px', fontWeight: 'bold' }}>PERIOD</TableHead>
                                            <TableHead className="uppercase tracking-wider py-4 font-bold" style={{ color: '#000000', fontSize: '14px', fontWeight: 'bold' }}>PAYMENT SUMMARY</TableHead>
                                            <TableHead className="uppercase tracking-wider py-4 text-center font-bold" style={{ color: '#000000', fontSize: '14px', fontWeight: 'bold' }}>STATUS</TableHead>
                                            <TableHead className="text-center uppercase tracking-wider pr-6 py-4 w-[160px] min-w-[160px] whitespace-nowrap font-bold" style={{ color: '#000000', fontSize: '14px', fontWeight: 'bold' }}>ACTIONS</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {isLoadingHistory ? (
                                            <TableRow>
                                                <TableCell colSpan={4} className="text-center py-12">
                                                    <div className="flex flex-col items-center justify-center">
                                                        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
                                                        <div className="text-sm font-bold text-muted-foreground mt-3 uppercase tracking-widest">Fetching Archives...</div>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ) : salarySlipHistory.length === 0 ? (
                                            <TableRow>
                                                <TableCell colSpan={4} className="text-center py-16">
                                                    <div className="flex flex-col items-center justify-center opacity-40">
                                                        <History className="h-12 w-12 text-gray-300 mb-2" />
                                                        <div className="text-sm font-bold text-muted-foreground uppercase tracking-wider font-bold tracking-widest">No salary slips found for {selectedYear}</div>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            (() => {
                                                const paginatedSlips = uniqueArchiveSlips.slice((archivePage - 1) * archivePerPage, archivePage * archivePerPage);

                                                if (paginatedSlips.length === 0) {
                                                    return (
                                                        <TableRow>
                                                            <TableCell colSpan={4} className="text-center py-16">
                                                                <div className="flex flex-col items-center justify-center opacity-40">
                                                                    <History className="h-12 w-12 text-gray-300 mb-2" />
                                                                    <div className="text-sm font-bold text-muted-foreground uppercase tracking-wider font-bold tracking-widest">No matching salary slips found</div>
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                }

                                                return paginatedSlips.map((slip) => {
                                                    const date = new Date(slip.generated_at);
                                                    const monthName = months[slip.month - 1];

                                                    return (
                                                        <TableRow key={slip.id} className="group hover:bg-gray-50/80 dark:hover:bg-gray-900/40 transition-colors">
                                                            <TableCell className="pl-6 py-4">
                                                                <div className="tracking-tight font-bold" style={{ color: '#000000', fontSize: '14px' }}>{monthName} {slip.year}</div>
                                                                <div className="mt-1.5 font-bold" style={{ color: '#000000', fontSize: '12px' }}>ID: {String(slip.id).slice(0, 8)} | Generated: {date.toLocaleDateString()}</div>
                                                            </TableCell>
                                                            <TableCell className="py-4">
                                                                <div className="flex flex-wrap gap-6">
                                                                    <div className="flex flex-col">
                                                                        <span className="uppercase" style={{ color: '#000000', fontSize: '12px' }}>GROSS EARNINGS</span>
                                                                        <span className="font-bold tabular-nums" style={{ color: '#000000', fontSize: '14px' }}>₹{slip.gross_salary != null ? Math.round(slip.gross_salary).toLocaleString('en-IN') : '-'}</span>
                                                                    </div>
                                                                    <div className="flex flex-col">
                                                                        <span className="uppercase" style={{ color: '#000000', fontSize: '12px' }}>NET SELECTION</span>
                                                                        <span className="font-bold tabular-nums" style={{ color: '#000000', fontSize: '14px' }}>₹{slip.net_salary != null ? Math.round(slip.net_salary).toLocaleString('en-IN') : '-'}</span>
                                                                    </div>
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="text-center py-4">
                                                                <div className="flex flex-col items-center gap-1">
                                                                    <Badge
                                                                        variant={slip.email_sent ? "default" : "secondary"}
                                                                        className={`border-none px-2.5 py-0.5 ${slip.email_sent ? "bg-emerald-50" : "bg-blue-50 shadow-sm"}`}
                                                                        style={{ color: slip.email_sent ? '#16A34A' : '#2563EB', fontSize: '12px', fontWeight: 'bold' }}
                                                                    >
                                                                        {slip.email_sent ? "EMAIL SENT" : "READY"}
                                                                    </Badge>
                                                                    {slip.email_sent_at && (
                                                                        <div className="uppercase tracking-tighter font-bold" style={{ color: '#000000', fontSize: '12px' }}>Ref: {new Date(slip.email_sent_at).toLocaleDateString()}</div>
                                                                    )}
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="text-center pr-6 py-4 w-[160px] min-w-[160px] whitespace-nowrap">
                                                                <div className="flex justify-center items-center gap-2">
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        onClick={() => handleViewSlip(slip)}
                                                                        className="h-8 w-8 p-0 rounded-lg border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-600 hover:text-white transition-all active:scale-95"
                                                                        title="View Salary Slip Details"
                                                                    >
                                                                        <EyeIcon className="h-4 w-4" />
                                                                    </Button>
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        onClick={() => handleDownloadSlip(slip.month, slip.year)}
                                                                        className="h-8 w-8 p-0 rounded-lg border-emerald-200 dark:border-emerald-800 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white transition-all active:scale-95"
                                                                        title="Download Salary Slip"
                                                                    >
                                                                        <Download className="h-4 w-4" />
                                                                    </Button>
                                                                    {isAdminOrHr && (
                                                                        <Button
                                                                            variant="outline"
                                                                            size="sm"
                                                                            onClick={() => handleOpenSendSlip(slip.month, slip.year)}
                                                                            disabled={isSalarySlipSending}
                                                                            className="h-8 w-8 p-0 rounded-lg border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 hover:bg-blue-600 hover:text-white transition-all active:scale-95"
                                                                            title="Send via Email"
                                                                        >
                                                                            <Send className="h-4 w-4" />
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                });
                                            })()
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                            {uniqueArchiveSlips.length > archivePerPage && (
                                <div className="p-4 border-t border-gray-50 dark:border-gray-800">
                                    <Pagination
                                        currentPage={archivePage}
                                        totalPages={Math.ceil(uniqueArchiveSlips.length / archivePerPage)}
                                        totalItems={uniqueArchiveSlips.length}
                                        itemsPerPage={archivePerPage}
                                        onPageChange={setArchivePage}
                                        showItemsPerPage={false}
                                    />
                                </div>
                            )}
                        </CardContent>
                    </Card>
                </div>
            </div>

            <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                {canViewAll && (
                    <div className="flex justify-center mb-6">
                        <TabsList className="inline-flex flex-wrap sm:flex-nowrap items-center justify-center h-auto sm:h-[52px] p-1.5 bg-white dark:bg-slate-900 border-2 border-[#000000] rounded-full shadow-sm gap-1.5 max-w-full">
                            <TabsTrigger
                                value="breakdown"
                                className="px-6 sm:px-8 h-10 sm:h-full rounded-full uppercase tracking-wider text-sm font-black text-black dark:text-slate-100 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 transition-all data-[state=active]:bg-gradient-to-r data-[state=active]:from-blue-600 data-[state=active]:to-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-md active:scale-95"
                            >
                                Breakdown
                            </TabsTrigger>
                            <TabsTrigger
                                value="documents"
                                className="px-6 sm:px-8 h-10 sm:h-full rounded-full uppercase tracking-wider text-sm font-black text-black dark:text-slate-100 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 transition-all data-[state=active]:bg-gradient-to-r data-[state=active]:from-blue-600 data-[state=active]:to-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-md active:scale-95"
                            >
                                Documents
                            </TabsTrigger>
                            {isAdminOrHr && (
                                <TabsTrigger
                                    value="history"
                                    className="px-6 sm:px-8 h-10 sm:h-full rounded-full uppercase tracking-wider text-sm font-black text-black dark:text-slate-100 bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 transition-all data-[state=active]:bg-gradient-to-r data-[state=active]:from-blue-600 data-[state=active]:to-indigo-600 data-[state=active]:text-white data-[state=active]:shadow-md active:scale-95"
                                >
                                    Increment
                                </TabsTrigger>
                            )}
                        </TabsList>
                    </div>
                )}

                {canViewAll && (
                    <TabsContent value="breakdown" className="space-y-6 pt-4">
                        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-12 items-stretch">
                            {/* Monthly Earnings & Deductions Comparison */}
                            <div className="md:col-span-2 lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
                                {/* Earnings Card */}
                                <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-xl transition-all duration-300 hover:shadow-2xl flex flex-col h-full">
                                    <div className="absolute top-0 right-0 -mr-16 -mt-16 h-48 w-48 bg-emerald-500/5 rounded-full blur-3xl" />

                                    <div className="p-6 pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                                        <div className="flex items-center gap-4">
                                            <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-emerald-600 dark:bg-emerald-900/20 dark:text-emerald-400 flex items-center justify-center shadow-inner shrink-0">
                                                <TrendingUp className="h-6 w-6" />
                                            </div>
                                            <div>
                                                <h3 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Earnings</h3>
                                                <p className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>Monthly Breakdown</p>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="p-0 flex-1 flex flex-col justify-between">
                                        <Table>
                                            <TableBody>
                                                <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                    <TableCell className="pl-6 py-4">
                                                        <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Basic Salary</span>
                                                    </TableCell>
                                                    <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.monthlyBasic)}</TableCell>
                                                </TableRow>
                                                <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                    <TableCell className="pl-6 py-4">
                                                        <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>HRA</span>
                                                    </TableCell>
                                                    <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.hra)}</TableCell>
                                                </TableRow>
                                                <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                    <TableCell className="pl-6 py-4">
                                                        <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Special Allowance</span>
                                                    </TableCell>
                                                    <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.specialAllowance)}</TableCell>
                                                </TableRow>
                                                {displaySalaryData.medicalAllowance > 0 && (
                                                    <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                        <TableCell className="pl-6 py-4">
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Medical Allowance</span>
                                                        </TableCell>
                                                        <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.medicalAllowance)}</TableCell>
                                                    </TableRow>
                                                )}
                                                {displaySalaryData.conveyanceAllowance > 0 && (
                                                    <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                        <TableCell className="pl-6 py-4">
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Conveyance Allowance</span>
                                                        </TableCell>
                                                        <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.conveyanceAllowance)}</TableCell>
                                                    </TableRow>
                                                )}
                                                {displaySalaryData.otherAllowance > 0 && (
                                                    <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                        <TableCell className="pl-6 py-4">
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Other Allowance</span>
                                                        </TableCell>
                                                        <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.otherAllowance)}</TableCell>
                                                    </TableRow>
                                                )}
                                            </TableBody>
                                        </Table>
                                        <div className="p-6 bg-emerald-50/40 dark:bg-emerald-900/10 border-t border-emerald-100 dark:border-emerald-800/50 rounded-b-3xl">
                                            <div className="flex justify-between items-center">
                                                <span className="uppercase tracking-widest font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Gross Total</span>
                                                <h4 className="tracking-tight font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.monthlyGross)}</h4>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Deductions Card */}
                                <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-xl transition-all duration-300 hover:shadow-2xl flex flex-col h-full">
                                    <div className="absolute top-0 right-0 -mr-16 -mt-16 h-48 w-48 bg-rose-500/5 rounded-full blur-3xl" />

                                    <div className="p-6 pb-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                                        <div className="flex items-center gap-4">
                                            <div className="h-12 w-12 rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-900/20 dark:text-rose-400 flex items-center justify-center shadow-inner shrink-0">
                                                <TrendingUp className="h-6 w-6 rotate-180" />
                                            </div>
                                            <div>
                                                <h3 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Deductions</h3>
                                                <p className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>Mandatory & Others</p>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="p-0 flex-1 flex flex-col justify-between">
                                        <Table>
                                            <TableBody>
                                                <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                    <TableCell className="pl-6 py-4">
                                                        <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Professional Tax</span>
                                                    </TableCell>
                                                    <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>-{formatCurrency(displaySalaryData.professionalTax)}</TableCell>
                                                </TableRow>
                                                <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                    <TableCell className="pl-6 py-4">
                                                        <div className="flex flex-col">
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Provident Fund (EPF)</span>
                                                            {displaySalaryData.pfNumber && (
                                                                <span className="text-[10px] text-muted-foreground uppercase tracking-widest mt-0.5">PF NO: {displaySalaryData.pfNumber}</span>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="text-right pr-6 py-4">
                                                        <div className="flex flex-col items-end">
                                                            <span className="font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>-{formatCurrency(displaySalaryData.pfEmployee)}</span>
                                                            <span className="text-[10px] text-emerald-600 font-bold uppercase tracking-tighter">Statutory Deduction</span>
                                                        </div>
                                                    </TableCell>
                                                </TableRow>

                                                {displaySalaryData.otherDeduction > 0 && (
                                                    <TableRow className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors border-none group">
                                                        <TableCell className="pl-6 py-4">
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Other Deductions</span>
                                                        </TableCell>
                                                        <TableCell className="text-right pr-6 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>-{formatCurrency(displaySalaryData.otherDeduction)}</TableCell>
                                                    </TableRow>
                                                )}
                                            </TableBody>
                                        </Table>
                                        <div className="p-6 bg-rose-50/40 dark:bg-rose-900/10 border-t border-rose-100 dark:border-rose-800/50 rounded-b-3xl">
                                            <div className="flex justify-between items-center">
                                                <span className="uppercase tracking-widest font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Total Deductions</span>
                                                <div className="flex flex-col items-end">
                                                    <h4 className="tracking-tight font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{formatCurrency(displaySalaryData.monthlyDeductions)}</h4>
                                                    <span className="text-[10px] text-rose-600 font-bold italic mt-1">
                                                        ({Math.round(displaySalaryData.pfEmployee)} EPF + {Math.round(displaySalaryData.professionalTax)} PT + {Math.round(displaySalaryData.otherDeduction)} Other = {Math.round(displaySalaryData.monthlyDeductions)})
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Net Take Home & High-level Summary */}
                            <div className="md:col-span-2 lg:col-span-4 flex flex-col justify-between gap-6 h-full">
                                <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white shadow-xl p-8 group flex-1 min-h-[280px] flex flex-col justify-between border-2 border-[#000000]">
                                    <div className="absolute top-0 right-0 -mr-20 -mt-20 h-80 w-80 bg-white/10 rounded-full blur-3xl group-hover:scale-110 transition-transform duration-700" />

                                    <div className="relative">
                                        <div className="h-14 w-14 rounded-2xl bg-white/10 backdrop-blur-md flex items-center justify-center border border-white/20 shadow-xl">
                                            <TrendingUp className="h-7 w-7 text-white" />
                                        </div>
                                        <div className="mt-6">
                                            <p className="uppercase tracking-[0.2em]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", fontSize: "12px", fontWeight: "900" }}>Net Take Home</p>
                                            <h2 className="tracking-tighter mt-2 font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", fontSize: "24px" }}>{formatCurrency(displaySalaryData.monthlyInHand)}</h2>
                                        </div>
                                    </div>

                                    <div className="relative space-y-4">
                                        <Separator className="bg-white/20" />
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <div className="h-2 w-2 rounded-full bg-emerald-300 animate-pulse" />
                                                <span className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", fontSize: "12px", fontWeight: "bold" }}>Payment Processed</span>
                                            </div>
                                            <div className="px-3 py-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 uppercase tracking-tighter" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", fontSize: "12px", fontWeight: "900" }}>Verified</div>
                                        </div>
                                    </div>
                                </div>

                                {/* Annual Summary Mini Card */}
                                <div className="relative overflow-hidden rounded-3xl bg-white text-black p-6 shadow-xl group border-2 border-[#000000]">
                                    <div className="flex items-center justify-between mb-4">
                                        <div className="flex items-center gap-3">
                                            <Calendar className="h-5 w-5 text-emerald-600" />
                                            <span className="text-sm font-bold tracking-tight">Annual Summary</span>
                                        </div>
                                        <Badge variant="outline" className="border-black px-2 py-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>
                                            {(() => {
                                                const m = selectedMonth === "all" ? new Date().getMonth() + 1 : parseInt(selectedMonth);
                                                const y = selectedYear;
                                                if (m >= 4) {
                                                    return `FY ${y}-${(y + 1).toString().slice(-2)}`;
                                                } else {
                                                    return `FY ${y - 1}-${y.toString().slice(-2)}`;
                                                }
                                            })()}
                                        </Badge>
                                    </div>
                                    <div className="space-y-3">
                                        <div className="flex justify-between items-center">
                                            <span className="uppercase tracking-widest font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Total CTC</span>
                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "900" }}>{formatCurrency(displaySalaryData.ctc_annual || displaySalaryData.annualCtc)}</span>
                                        </div>
                                        <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border border-black/10">
                                            <div className="h-full bg-emerald-500 rounded-full" style={{ width: '100%' }} />
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Bank Details Overhaul */}
                            <div className="lg:col-span-12">
                                <div className="relative overflow-hidden rounded-[2.5rem] bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-2xl">
                                    <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500" />

                                    <div className="p-6 sm:p-8 pb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                        <div className="flex items-center gap-4 min-w-0">
                                            <div className="h-14 w-14 rounded-3xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center border border-slate-100 dark:border-slate-800 shadow-inner group transition-all duration-300 shrink-0">
                                                <CreditCard className="h-7 w-7 text-indigo-600 dark:text-indigo-400" />
                                            </div>
                                            <div className="min-w-0">
                                                <h3 className="tracking-tight font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px" }}>Bank & Statutory Details</h3>
                                                <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "500" }}>Payment endpoints & identification numbers</p>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-3 shrink-0">
                                            <Button
                                                variant="outline"
                                                onClick={toggleSensitive}
                                                className="h-11 px-6 rounded-2xl transition-all active:scale-95"
                                                style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", backgroundColor: "#10B981", fontSize: "14px", fontWeight: "900", textTransform: "uppercase", letterSpacing: "0.1em" }}
                                            >
                                                {showSensitive ? <EyeSlashIcon className="h-4 w-4 mr-2" /> : <EyeIcon className="h-4 w-4 mr-2" />}
                                                {showSensitive ? 'Hide' : 'Show'} Protected
                                            </Button>
                                            {isAdminOrHr && (
                                                <Button
                                                    onClick={openBankEditDialog}
                                                    className="h-11 px-6 rounded-2xl shadow-lg shadow-slate-200 dark:shadow-none hover:translate-y-[-2px] transition-all active:scale-95"
                                                    style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#FFFFFF", backgroundColor: "#10B981", fontSize: "14px", fontWeight: "900", textTransform: "uppercase", letterSpacing: "0.1em" }}
                                                >
                                                    <Edit className="h-4 w-4 mr-2" />
                                                    Modify Records
                                                </Button>
                                            )}
                                        </div>
                                    </div>

                                    <div className="px-6 sm:px-8 pb-8 pt-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5 items-stretch">
                                            {[
                                                { label: 'Primary Bank', value: displaySalaryData.bankName, icon: '🏦', color: 'blue' },
                                                { label: 'Account Number', value: displaySalaryData.accountNumber, mask: 4, icon: '💳', color: 'indigo' },
                                                { label: 'IFSC Protocol', value: displaySalaryData.ifscCode, icon: '📋', color: 'purple' },
                                                { label: 'UAN Identity', value: displaySalaryData.uanNumber, icon: '🔖', color: 'slate' },
                                                { label: 'PF Identity', value: displaySalaryData.pfNumber, icon: '🆔', color: 'emerald' }
                                            ].map((item, idx) => (
                                                <div key={idx} className="group relative h-full">
                                                    <div className="relative z-10 p-5 h-full flex flex-col justify-between rounded-3xl bg-slate-50/50 dark:bg-slate-800/20 border-2 border-[#000000] transition-all duration-300 hover:bg-white dark:hover:bg-slate-800 shadow-sm hover:shadow-xl">
                                                        <div className="flex items-center justify-between gap-2 mb-3">
                                                            <span className="uppercase tracking-[0.12em] font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "13px" }}>{item.label}</span>
                                                            <span className="text-lg grayscale group-hover:grayscale-0 transition-all shrink-0">{item.icon}</span>
                                                        </div>
                                                        <p className="text-base font-black text-slate-800 dark:text-white tracking-tight break-words [overflow-wrap:anywhere]">
                                                            {maskData(item.value, item.mask)}
                                                        </p>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>

                                        <div className="mt-8 p-6 rounded-[2rem] bg-indigo-50/30 dark:bg-indigo-900/10 border-2 border-[#000000] flex flex-col md:flex-row items-center justify-between gap-6">
                                            <div className="flex items-center gap-6">
                                                <div className="h-12 w-12 rounded-2xl bg-white dark:bg-slate-900 flex items-center justify-center shadow-md animate-bounce">
                                                    <Calendar className="h-6 w-6 text-indigo-600" />
                                                </div>
                                                <div>
                                                    <h4 className="tracking-tight font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Standard Working Cycle</h4>
                                                    <p className="mt-0.5" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Performance is assessed based on this standard monthly cycle.</p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-3">
                                                <div className="text-right hidden sm:block">
                                                    <p className="uppercase tracking-widest font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Monthly Quota</p>
                                                    <p className="leading-none font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{displaySalaryData.workingDays} Days</p>
                                                </div>
                                                <div className="h-10 w-px bg-indigo-100 dark:bg-indigo-800 mx-2 hidden sm:block" />
                                                <div className={`h-12 px-6 rounded-2xl flex items-center gap-3 shadow-lg font-black text-xs uppercase tracking-widest transition-all duration-300 ${displaySalaryData.is_active !== false
                                                    ? 'bg-emerald-600 text-white shadow-emerald-200/50 dark:shadow-none'
                                                    : 'bg-amber-600 text-white shadow-amber-200/50 dark:shadow-none'
                                                    }`}>
                                                    {displaySalaryData.is_active !== false ? <CheckCircle2 className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                                                    <span style={{ fontSize: '14px' }}>{displaySalaryData.is_active !== false ? 'Active Structure' : 'Inactive Structure'}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </TabsContent>
                )}

                <TabsContent value="documents" className={isAdminOrHr ? "space-y-6 pt-4" : "space-y-6"}>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                        {/* Foundation Documents - Left Side */}
                        <div className="lg:col-span-5 space-y-6">
                            <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-xl p-6 group h-full">
                                <div className="absolute top-0 right-0 -mr-16 -mt-16 h-64 w-64 bg-blue-500/5 rounded-full blur-3xl group-hover:bg-blue-500/10 transition-all duration-700" />

                                <div className="relative flex items-center gap-5 mb-10">
                                    <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center shadow-lg shadow-blue-200 dark:shadow-none transform group-hover:rotate-6 transition-transform">
                                        <Briefcase className="h-7 w-7 text-white" />
                                    </div>
                                    <div>
                                        <h3 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Foundation Documents</h3>
                                        <div className="flex items-center gap-2 mt-0.5">
                                            <div className="h-1.5 w-4 rounded-full bg-blue-500" />
                                            <p className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>ONBOARDING & SALARY STRUCTURE</p>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-5">
                                    {/* Offer Letter Card - Only visible to Admin or HR (viewing others) */}
                                    {isAdminOrHr && (
                                        <div className="relative p-5 rounded-2xl border-2 border-[#000000] bg-slate-50/50 dark:bg-slate-800/20 hover:bg-white dark:hover:bg-slate-800/40 transition-all duration-300 group/item overflow-hidden">
                                            <div className="absolute top-0 right-0 w-32 h-32 bg-blue-500/5 rounded-full blur-2xl -mr-16 -mt-16 transition-opacity opacity-0 group-hover/item:opacity-100" />
                                            <div className="flex justify-between items-center relative z-10">
                                                <div className="flex items-center gap-4">
                                                    <div className="h-12 w-12 rounded-xl bg-white dark:bg-slate-900 flex items-center justify-center shadow-sm border border-slate-100 dark:border-slate-800 group-hover/item:scale-110 group-hover/item:shadow-blue-100 dark:group-hover/item:shadow-none transition-all">
                                                        <FileText className="h-6 w-6 text-blue-600" />
                                                    </div>
                                                    <div>
                                                        <h4 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Offer Letter</h4>
                                                        <div className="flex items-center gap-2 mt-1">
                                                            <Badge variant="secondary" className="uppercase tracking-tighter h-4.5 bg-blue-50 dark:bg-blue-900/40 border-none px-2" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Official Contract</Badge>
                                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>PDF • 1.2 MB</span>
                                                        </div>
                                                    </div>
                                                </div>
                                                <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={handleOpenOfferLetterDialog}
                                                    className="h-11 w-11 rounded-xl hover:bg-blue-600 hover:text-white transition-all transform hover:scale-110 active:scale-95 shadow-sm"
                                                >
                                                    <Download className="h-5 w-5" />
                                                </Button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Salary Annexure Card */}
                                    <div className="relative p-5 rounded-2xl border-2 border-[#000000] bg-slate-50/50 dark:bg-slate-800/20 hover:bg-white dark:hover:bg-slate-800/40 transition-all duration-300 group/item overflow-hidden">
                                        <div className="absolute top-0 right-0 w-32 h-32 bg-purple-500/5 rounded-full blur-2xl -mr-16 -mt-16 transition-opacity opacity-0 group-hover/item:opacity-100" />
                                        <div className="flex justify-between items-center relative z-10">
                                            <div className="flex items-center gap-4">
                                                <div className="h-12 w-12 rounded-xl bg-white dark:bg-slate-900 flex items-center justify-center shadow-sm border border-slate-100 dark:border-slate-800 group-hover/item:scale-110 group-hover/item:shadow-purple-100 dark:group-hover/item:shadow-none transition-all">
                                                    <LayoutGrid className="h-6 w-6 text-purple-600" />
                                                </div>
                                                <div>
                                                    <h4 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Salary Annexure</h4>
                                                    <div className="flex items-center gap-2 mt-1">
                                                        <Badge variant="secondary" className="uppercase tracking-tighter h-4.5 bg-purple-50 dark:bg-purple-900/40 border-none px-2" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Current CTC Structure</Badge>
                                                        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-100 dark:border-emerald-800/50">
                                                            <div className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                                            <span className="uppercase tracking-tighter font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#10B981", fontSize: "12px" }}>Active</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="flex gap-2">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={handleDownloadAnnexure}
                                                    className="h-11 w-11 rounded-xl hover:bg-purple-600 hover:text-white transition-all transform hover:scale-110 active:scale-95 shadow-sm border-2 border-purple-100 dark:border-purple-900/50"
                                                    title="Download Annexure"
                                                >
                                                    <Download className="h-5 w-5" />
                                                </Button>
                                                {isAdminOrHr && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={handleSendAnnexure}
                                                        disabled={isAnnexureSending}
                                                        className={`h-11 w-11 rounded-xl transition-all transform hover:scale-110 active:scale-95 shadow-sm ${isAnnexureSending ? 'bg-slate-100' : 'hover:bg-blue-500 hover:text-white'}`}
                                                        title="Email to Employee"
                                                    >
                                                        {isAnnexureSending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className={`h-5 w-5 ${!isAnnexureSending && 'text-blue-500 group-hover/item:text-inherit'}`} />}
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-8 p-4 rounded-2xl bg-yellow-50/50 dark:bg-yellow-950/20 border-2 border-[#000000]">
                                    <div className="flex gap-3">
                                        <AlertCircle className="h-5 w-5 text-yellow-600 shrink-0" />
                                        <p className="leading-relaxed" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#A16207", fontSize: "12px" }}>
                                            Foundation documents are issued during the hiring process. If you notice any discrepancies, please reach out to the HR department immediately.
                                        </p>
                                    </div>
                                </div>
                            </div>

                        </div>

                        {/* Increment Journey - Right Side */}
                        <div className="lg:col-span-7 space-y-6">
                            <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-xl p-6 group h-full flex flex-col">
                                <div className="absolute bottom-0 right-0 -mr-20 -mb-20 h-80 w-80 bg-emerald-500/5 rounded-full blur-3xl group-hover:bg-emerald-500/10 transition-all duration-700" />

                                <div className="relative flex justify-between items-start mb-8">
                                    <div className="flex items-center gap-5">
                                        <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-200 dark:shadow-none transform group-hover:-rotate-6 transition-transform">
                                            <TrendingUp className="h-7 w-7 text-white" />
                                        </div>
                                        <div>
                                            <h3 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Growth Journey</h3>
                                            <div className="flex items-center gap-2 mt-0.5">
                                                <div className="h-1.5 w-4 rounded-full bg-emerald-500" />
                                                <p className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>REVISION & INCREMENT LETTERS</p>
                                            </div>
                                        </div>
                                    </div>
                                    {increments.length > 0 && (
                                        <div className="flex flex-col items-end">
                                            <span className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>TOTAL GROWTH</span>
                                            <span className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                                +{increments.reduce((acc, inc) => acc + inc.increment_percentage, 0).toFixed(1)}%
                                            </span>
                                        </div>
                                    )}
                                </div>

                                <div className="relative flex-1 space-y-4 max-h-[500px] overflow-y-auto overflow-x-hidden min-w-0 px-4 sm:px-8 pt-10 scrollbar-thin scrollbar-thumb-slate-200 dark:scrollbar-thumb-slate-800 scrollbar-track-transparent">
                                    {sortedIncrements.length > 0 ? (
                                        <div className="space-y-4 min-w-0">
                                            {sortedIncrements
                                                .slice((growthPage - 1) * growthPerPage, growthPage * growthPerPage)
                                                .map((inc, index) => {
                                                    const effectiveDate = new Date(inc.effective_date);
                                                    const createdDate = new Date(inc.created_at);
                                                    const isLatest = index === 0 && growthPage === 1;

                                                    return (
                                                        <div key={inc.id} className={`group/inc relative p-4 sm:p-5 rounded-2xl border-2 border-[#000000] min-w-0 transition-all duration-300 ${isLatest
                                                            ? 'bg-gradient-to-br from-emerald-50/80 to-teal-50/80 dark:from-emerald-900/20 dark:to-teal-900/20 shadow-md shadow-emerald-500/5 scale-[1.02] z-10'
                                                            : 'bg-white dark:bg-gray-800/30 hover:bg-slate-50/50 dark:hover:bg-slate-800/50'
                                                            }`}>
                                                            {isLatest && (
                                                                <div className="absolute -top-3 left-6 z-20">
                                                                    <Badge className="border-none uppercase tracking-widest px-2.5 shadow-lg shadow-emerald-600/20" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", backgroundColor: "#10B981", color: "#FFFFFF", fontSize: "12px" }}>Active Revision</Badge>
                                                                </div>
                                                            )}

                                                            <div className="flex justify-between items-center gap-3 sm:gap-4 min-w-0 w-full">
                                                                <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                                                    <div className={`h-12 w-12 shrink-0 rounded-xl flex items-center justify-center border-2 transition-all ${isLatest
                                                                        ? 'bg-white dark:bg-slate-950 border-emerald-400/30 shadow-inner group-hover/inc:rotate-12'
                                                                        : 'bg-slate-50 dark:bg-slate-800/80 border-slate-100 dark:border-slate-700'
                                                                        }`}>
                                                                        <FileText className={`h-6 w-6 ${isLatest ? 'text-emerald-600' : 'text-slate-400'}`} />
                                                                    </div>
                                                                    <div className="min-w-0 flex-1">
                                                                        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                                                                            <h4 className={`font-bold text-sm ${isLatest ? 'text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Revision: {effectiveDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span>
                                                                            </h4>
                                                                            <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full shrink-0 transition-all`} style={{ backgroundColor: "#FFFFFF", color: "#10B981", fontSize: "12px", border: "1px solid #10B981" }}>
                                                                                <TrendingUp className="h-3 w-3" />
                                                                                <span className="uppercase tracking-tighter font-bold" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#10B981", fontSize: "12px" }}>+{inc.increment_percentage}%</span>
                                                                            </div>
                                                                        </div>
                                                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 min-w-0">
                                                                            <Badge 
                                                                                variant="outline" 
                                                                                className="border-slate-200 dark:border-slate-700 uppercase tracking-tighter h-auto py-0.5 px-2 max-w-[180px] sm:max-w-[260px] truncate inline-block shrink-0" 
                                                                                title={inc.reason}
                                                                                style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}
                                                                            >
                                                                                {inc.reason}
                                                                            </Badge>
                                                                            <span className="shrink-0 text-slate-700 dark:text-slate-300" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>• Issued on {createdDate.toLocaleDateString()}</span>
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                                <div className="flex gap-2 shrink-0 items-center">
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        onClick={() => handleDownloadIncrementLetter(inc.id.toString(), inc.effective_date)}
                                                                        className={`h-10 w-10 rounded-xl border-2 transition-all font-bold ${isLatest
                                                                            ? 'bg-white dark:bg-slate-900 border-emerald-200 hover:bg-emerald-600 hover:border-emerald-600 hover:text-white'
                                                                            : 'border-slate-100 dark:border-slate-800 hover:bg-slate-900 dark:hover:bg-slate-100 hover:text-white dark:hover:text-black hover:border-transparent'
                                                                            }`}
                                                                    >
                                                                        <Download className="h-5 w-5" />
                                                                    </Button>
                                                                    {isAdminOrHr && (
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={() => handleSendIncrementLetter(inc.id.toString())}
                                                                            className={`h-10 w-10 rounded-xl transition-all ${isLatest ? 'hover:bg-emerald-600 hover:text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'} text-emerald-600`}
                                                                            title="Email to Employee"
                                                                        >
                                                                            <Send className="h-4 w-4" />
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })}

                                            {sortedIncrements.length > growthPerPage && (
                                                <div className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800">
                                                    <Pagination
                                                        currentPage={growthPage}
                                                        totalPages={Math.ceil(sortedIncrements.length / growthPerPage)}
                                                        totalItems={sortedIncrements.length}
                                                        itemsPerPage={growthPerPage}
                                                        onPageChange={setGrowthPage}
                                                        showItemsPerPage={false}
                                                    />
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="flex flex-col items-center justify-center py-20 text-center flex-1">
                                            <div className="relative mb-6">
                                                <div className="absolute inset-0 bg-emerald-500/10 rounded-full blur-2xl animate-pulse" />
                                                <div className="relative h-20 w-20 rounded-3xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center border-2 border-slate-100 dark:border-slate-700">
                                                    <History className="h-10 w-10 text-slate-300" />
                                                </div>
                                            </div>
                                            <h4 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Growth Journey Awaits</h4>
                                            <div className="mt-2 space-y-1">
                                                <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Your professional growth records will be cataloged here sequentially.</p>
                                                <div className="flex items-center justify-center gap-2 mt-4">
                                                    <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Verified by HR Operations</span>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </TabsContent>


                {isAdminOrHr && (
                    <TabsContent value="history" className="space-y-6 pt-4">
                        <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-gray-900 border-2 border-[#000000] shadow-xl overflow-x-hidden">
                            <div className="absolute top-0 right-0 -mr-16 -mt-16 h-64 w-64 bg-indigo-500/5 rounded-full blur-3xl" />

                            <div className="p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 relative z-10">
                                <div className="flex items-center gap-4">
                                    <div className="h-12 w-12 rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-900/20 dark:text-indigo-400 flex items-center justify-center shadow-inner">
                                        <History className="h-6 w-6" />
                                    </div>
                                    <div>
                                        <h3 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Revision Timeline</h3>
                                        <p className="uppercase tracking-widest" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>GROWTH TRACKING & HISTORICAL DATA</p>
                                    </div>
                                </div>
                                {canEdit && (
                                    <Button onClick={() => setShowIncrementForm(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl px-6 shadow-lg shadow-indigo-600/20 transition-all hover:scale-105 active:scale-95">
                                        <Plus className="mr-2 h-4 w-4" /> New Increment
                                    </Button>
                                )}
                            </div>

                            <div className="overflow-x-auto">
                                <Table className="w-full min-w-[780px] lg:min-w-0">
                                    <TableHeader className="bg-slate-50/50 dark:bg-slate-800/50">
                                        <TableRow className="border-b border-slate-100 dark:border-slate-800 hover:bg-transparent">
                                            <TableHead className="pl-8 py-5" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold", textTransform: "uppercase" }}>Date & Impact</TableHead>
                                            <TableHead className="py-5" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold", textTransform: "uppercase" }}>CTC Transformation</TableHead>
                                            <TableHead className="py-5 text-center" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold", textTransform: "uppercase" }}>Growth Factor</TableHead>
                                            <TableHead className="py-5 min-w-[180px] max-w-[260px]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold", textTransform: "uppercase" }}>Reasoning</TableHead>
                                            <TableHead className="text-center pr-8 py-5 w-[150px] min-w-[150px] shrink-0 whitespace-nowrap" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold", textTransform: "uppercase" }}>Actions</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {increments.length === 0 ? (
                                            <TableRow>
                                                <TableCell colSpan={5} className="h-48 text-center">
                                                    <div className="flex flex-col items-center justify-center text-muted-foreground italic">
                                                        <History className="h-10 w-10 mb-3 opacity-20" />
                                                        <p className="text-sm font-medium">No previous growth records found in our archives.</p>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            increments
                                                .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
                                                .map((inc, idx) => {
                                                    const effectiveDate = new Date(inc.effective_date);
                                                    const createdDate = new Date(inc.created_at);
                                                    const isTop = idx === 0;

                                                    return (
                                                        <TableRow key={inc.id} className="group hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-all border-b border-slate-50 dark:border-slate-800 last:border-0">
                                                            <TableCell className="pl-8 py-5">
                                                                <div className="flex items-center gap-4">
                                                                    <div className={`h-2.5 w-2.5 rounded-full ${isTop ? 'bg-indigo-600 animate-pulse ring-4 ring-indigo-600/10' : 'bg-slate-300 dark:bg-slate-700'}`} />
                                                                    <div>
                                                                        <div className="leading-none mb-1.5" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{effectiveDate.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })}</div>
                                                                        <div className="uppercase tracking-tighter" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Effective From</div>
                                                                    </div>
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="py-5">
                                                                <div className="flex flex-col gap-1">
                                                                    <span className="line-through flex items-center gap-1.5 leading-none" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>
                                                                        {formatCurrency(inc.previous_salary)}
                                                                    </span>
                                                                    <span className="flex items-center gap-1.5 leading-none" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                                                                        {formatCurrency(inc.new_salary)}
                                                                        <TrendingUp className="h-3 w-3" />
                                                                    </span>
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="py-5">
                                                                <div className="flex justify-center">
                                                                    <Badge className="border-none rounded-full px-3 py-0.5 shadow-sm" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", backgroundColor: "transparent" }}>
                                                                        +{inc.increment_percentage}%
                                                                    </Badge>
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="py-5 max-w-[260px] min-w-[180px]">
                                                                <div className="max-w-[260px] min-w-0">
                                                                    <p 
                                                                        className="line-clamp-2 break-words [overflow-wrap:anywhere] [word-break:break-word] text-sm leading-snug" 
                                                                        style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", overflowWrap: "anywhere", wordBreak: "break-word" }}
                                                                        title={inc.reason}
                                                                    >
                                                                        {inc.reason}
                                                                    </p>
                                                                    <p className="text-[9px] text-muted-foreground font-semibold uppercase tracking-tight mt-1">Record UUID: {inc.id.toString().slice(0, 8)}...</p>
                                                                </div>
                                                            </TableCell>
                                                            <TableCell className="text-center pr-8 py-5 w-[150px] min-w-[150px] shrink-0 whitespace-nowrap">
                                                                <div className="flex justify-center gap-2 items-center">
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleViewIncrementDetail(inc.id.toString())}
                                                                        className="h-9 w-9 p-0 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-100 dark:border-slate-800 transition-all shadow-sm"
                                                                        title="View Details"
                                                                    >
                                                                        <EyeIcon className="h-4 w-4 text-emerald-600" />
                                                                    </Button>
                                                                    <Button
                                                                        variant="ghost"
                                                                        size="sm"
                                                                        onClick={() => handleDownloadIncrementLetter(inc.id.toString(), inc.effective_date)}
                                                                        className="h-9 w-9 p-0 rounded-xl hover:bg-slate-900 dark:hover:bg-slate-100 hover:text-white dark:hover:text-black border border-transparent hover:border-slate-800 transition-all shadow-sm"
                                                                        title="Download Official Letter"
                                                                    >
                                                                        <Download className="h-4 w-4" />
                                                                    </Button>
                                                                    {isAdminOrHr && (
                                                                        <Button
                                                                            variant="ghost"
                                                                            size="sm"
                                                                            onClick={() => handleSendIncrementLetter(inc.id.toString())}
                                                                            className="h-9 w-9 p-0 rounded-xl hover:bg-indigo-600 hover:text-white border border-transparent transition-all shadow-sm text-indigo-600"
                                                                            title="Dispatch to Email"
                                                                        >
                                                                            <Send className="h-4 w-4" />
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                })
                                        )}
                                    </TableBody>
                                </Table>
                            </div>


                        </div>
                    </TabsContent>
                )}
            </Tabs >

            {/* Bank Details Edit Dialog */}
            < Dialog open={isBankEditDialogOpen} onOpenChange={setIsBankEditDialogOpen} >
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto border-2 border-[#000000] rounded-3xl shadow-2xl">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <CreditCard className="h-5 w-5 text-blue-500" />
                            Edit Bank & Payment Details
                        </DialogTitle>
                        <DialogDescription>
                            Update bank information, payment mode, and statutory details. This will not affect salary structure calculations.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-4">
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="bank_name">Bank Name</Label>
                                <Input
                                    id="bank_name"
                                    value={bankForm.bank_name}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, bank_name: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') }))}
                                    placeholder="Enter bank name"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="bank_account">Account Number</Label>
                                <Input
                                    id="bank_account"
                                    value={bankForm.bank_account}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, bank_account: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') }))}
                                    placeholder="Enter account number"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="ifsc_code">IFSC Code</Label>
                                <Input
                                    id="ifsc_code"
                                    value={bankForm.ifsc_code}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, ifsc_code: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') }))}
                                    placeholder="Enter IFSC code"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="uan_number">UAN Number</Label>
                                <Input
                                    id="uan_number"
                                    value={bankForm.uan_number}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, uan_number: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') }))}
                                    placeholder="Enter UAN number"
                                />
                            </div>
                        </div>

                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="payment_mode">Payment Mode</Label>
                                <Select
                                    value={bankForm.payment_mode}
                                    onValueChange={(value) => setBankForm(prev => ({ ...prev, payment_mode: value }))}
                                >
                                    <SelectTrigger className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800">
                                        <SelectValue placeholder="Select payment mode" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                                        <SelectItem value="Cash">Cash</SelectItem>
                                        <SelectItem value="Cheque">Cheque</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="working_days_per_month">Working Days per Month</Label>
                                <Input
                                    id="working_days_per_month"
                                    type="number"
                                    max="31"
                                    value={bankForm.working_days_per_month}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, working_days_per_month: e.target.value === '' ? '' : parseInt(e.target.value) }))}
                                    placeholder="e.g. 26"
                                    className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                />
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="pf_no">PF Number</Label>
                                <Input
                                    id="pf_no"
                                    value={bankForm.pf_no}
                                    onChange={(e) => setBankForm(prev => ({ ...prev, pf_no: e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '') }))}
                                    placeholder="Enter PF number"
                                    className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Variable Pay Section */}
                    <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
                        <p className="text-sm font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider mb-4">Variable Pay</p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-2">
                                <Label htmlFor="variable_pay_type">Variable Pay Type</Label>
                                <Select
                                    value={bankForm.variable_pay_type}
                                    onValueChange={(value) => setBankForm((prev: any) => ({ ...prev, variable_pay_type: value, variable_pay_value: value === 'none' ? 0 : prev.variable_pay_value }))}
                                >
                                    <SelectTrigger className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800">
                                        <SelectValue placeholder="Select type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">None</SelectItem>
                                        <SelectItem value="fixed">Fixed Amount (₹)</SelectItem>
                                        <SelectItem value="percentage">Percentage (%)</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            <div className="space-y-2">
                                <Label htmlFor="variable_pay_value">
                                    {bankForm.variable_pay_type === 'percentage' ? 'Variable Pay (%)' : 'Variable Pay (₹)'}
                                </Label>
                                <Input
                                    id="variable_pay_value"
                                    type="number"
                                    min="0"
                                    step={bankForm.variable_pay_type === 'percentage' ? '0.01' : '1'}
                                    value={bankForm.variable_pay_value}
                                    onChange={(e) => setBankForm((prev: any) => ({ ...prev, variable_pay_value: e.target.value }))}
                                    placeholder={bankForm.variable_pay_type === 'percentage' ? 'e.g. 10' : 'e.g. 60000'}
                                    disabled={bankForm.variable_pay_type === 'none'}
                                    className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800 disabled:opacity-50"
                                />
                            </div>
                        </div>
                    </div>

                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setIsBankEditDialogOpen(false)}
                            disabled={isUpdatingBank}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleUpdateBankDetails}
                            disabled={isUpdatingBank}
                            className="bg-blue-600 hover:bg-blue-700"
                        >
                            {isUpdatingBank ? (
                                <>
                                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                    Updating...
                                </>
                            ) : (
                                <>
                                    <Save className="mr-2 h-4 w-4" />
                                    Update Details
                                </>
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog >

            {/* Inline Increment Form */}
            {
                showIncrementForm && (
                    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
                        <div className="bg-[#F4F5F6] rounded-xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto border-2 border-[#000000]">
                            <div className="p-6 border-b-2 border-black bg-[#EEF3FF]">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
    <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-blue-600 text-white">
        <TrendingUp className="w-5 h-5" />
    </div>

    <div className="flex flex-col">
  <h2>Process Salary Increment</h2>
  <p className="text-sm text-gray-700 mt-1">Recognize performance, reward dedication, and support career growth.</p>
</div> 
</div>
                                    <Button variant="ghost" size="sm" onClick={() => setShowIncrementForm(false)}>
                                        ×
                                    </Button>
                                </div>
                            </div>

                            <form onSubmit={incrementForm.handleSubmit(handleCreateIncrement)} className="p-6 space-y-6">
                                <div className="p-4 bg-gray-50 dark:bg-gray-800 rounded-lg border-2 border-[#000000]">
                                    <p className="text-sm text-muted-foreground">Current Annual CTC</p>
                                    <p className="text-xl font-bold">
                                        {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(currentCtc)}
                                    </p>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label>Increment Amount (₹)</Label>
                                        <Input
                                            type="number"
                                            onChange={handleAmountChange}
                                            value={incrementForm.watch('incrementAmount')}
                                            placeholder="Enter increment amount"
                                            className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>Percentage (%)</Label>
                                        <Input
                                            type="number"
                                            step="0.01"
                                            onChange={handlePercentChange}
                                            value={incrementForm.watch('incrementPercentage')}
                                            placeholder="Enter percentage"
                                            className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>New Annual CTC (₹)</Label>
                                    <Input
                                        type="number"
                                        onChange={handleNewCtcChange}
                                        value={incrementForm.watch('newCtc')}
                                        className="text-lg font-bold text-green-600 border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                        placeholder="Enter new CTC"
                                    />
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label>Variable Pay Type</Label>
                                        <Controller
                                            name="variablePayType"
                                            control={incrementForm.control}
                                            render={({ field }) => (
                                                <Select onValueChange={field.onChange} value={field.value}>
                                                    <SelectTrigger className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800">
                                                        <SelectValue placeholder="Select Type" />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="none">No Variable Pay</SelectItem>
                                                        <SelectItem value="fixed">Fixed Amount</SelectItem>
                                                        <SelectItem value="percentage">Percentage</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            )}
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>Variable Pay</Label>
                                        <Input
                                            type="number"
                                            {...incrementForm.register('variablePayValue', { valueAsNumber: true })}
                                            placeholder="Enter variable pay"
                                            className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <Label>Effective Date</Label>
                                    <Input
                                        type="date"
                                        {...incrementForm.register('effectiveDate')}
                                        className="border-2 border-[#000000] h-10 bg-white dark:bg-slate-800"
                                    />
                                </div>

                                <div className="space-y-2">
                                    <Label>Reason / Remarks</Label>
                                    <Textarea
                                        {...incrementForm.register('reason', {
                                            onChange: (e) => {
                                                e.target.value = e.target.value.replace(/[^\p{L}\p{N}\p{P}\p{Z}\p{M}]/gu, '');
                                            }
                                        })}
                                        placeholder="e.g. Annual Appraisal, Promotion, etc."
                                        rows={3}
                                        className="border-2 border-[#000000] bg-white dark:bg-slate-800"
                                    />
                                </div>

                                <div className="flex gap-3 pt-4">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setShowIncrementForm(false)}
                                        className="flex-1"
                                    >
                                        Cancel
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isCreatingIncrement}
                                        className="flex-1 bg-green-600 hover:bg-green-700"
                                    >
                                        {isCreatingIncrement ? (
                                            <>
                                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                Processing...
                                            </>
                                        ) : (
                                            <>
                                                <TrendingUp className="mr-2 h-4 w-4" />
                                                Process Increment
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </form>
                        </div>
                    </div>
                )
            }



            {/* Increment Detail Dialog */}
            <Dialog open={isViewingIncrement} onOpenChange={setIsViewingIncrement}>
                <DialogContent className="sm:max-w-[520px] w-[95vw] max-h-[90vh] flex flex-col p-0 overflow-hidden !border-2 !border-[#000000] !rounded-3xl shadow-2xl bg-white dark:bg-slate-900">
                    <DialogHeader className="!bg-[#bae6fd] !text-slate-900 !px-6 !py-5 !pr-14 !border-b-2 !border-[#000000] !w-full relative shrink-0">
                        <DialogTitle className="text-xl font-bold tracking-tight flex items-center gap-2.5 !text-slate-900">
                            <History className="h-5 w-5 text-indigo-600 shrink-0" />
                            Growth Details
                        </DialogTitle>
                        <DialogDescription className="text-slate-600 font-bold uppercase tracking-wider text-[11px] mt-0.5">
                            Official Increment Record
                        </DialogDescription>
                    </DialogHeader>

                    <div className="p-6 space-y-5 overflow-y-auto overflow-x-hidden flex-1 min-h-0 min-w-0 bg-white dark:bg-slate-900">
                        {isLoadingIncrementDetail ? (
                            <div className="py-12 flex flex-col items-center justify-center space-y-4">
                                <Loader2 className="h-10 w-10 animate-spin text-indigo-600" />
                                <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">Retrieving Secure Data...</p>
                            </div>
                        ) : selectedIncrementDetail ? (
                            <div className="space-y-4 min-w-0">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 min-w-0 w-full items-stretch">
                                    <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border-2 border-[#000000] min-w-0 overflow-hidden flex flex-col justify-between">
                                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1 truncate">Previous CTC</p>
                                        <p className="text-base sm:text-lg font-black text-slate-700 dark:text-slate-300 truncate tabular-nums" title={formatCurrency(selectedIncrementDetail.previous_salary)}>
                                            {formatCurrency(selectedIncrementDetail.previous_salary)}
                                        </p>
                                    </div>
                                    <div className="p-3.5 sm:p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-900/10 border-2 border-[#000000] min-w-0 overflow-hidden flex flex-col justify-between">
                                        <p className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider mb-1 truncate">New CTC</p>
                                        <p className="text-base sm:text-lg font-black text-emerald-700 dark:text-emerald-400 truncate tabular-nums" title={formatCurrency(selectedIncrementDetail.new_salary)}>
                                            {formatCurrency(selectedIncrementDetail.new_salary)}
                                        </p>
                                    </div>
                                </div>

                                <div className="space-y-3 min-w-0 w-full rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 p-4">
                                    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-200/80 dark:border-slate-700/60 min-w-0">
                                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider shrink-0">Hike Amount</span>
                                        <span className="text-sm font-black text-indigo-600 truncate tabular-nums">{formatCurrency(selectedIncrementDetail.increment_amount)}</span>
                                    </div>
                                    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-200/80 dark:border-slate-700/60 min-w-0">
                                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider shrink-0">Growth %</span>
                                        <Badge className="bg-indigo-600 text-white font-black rounded-full px-3 py-0.5 shrink-0">+{selectedIncrementDetail.increment_percentage}%</Badge>
                                    </div>
                                    <div className="flex items-center justify-between gap-3 py-1.5 min-w-0">
                                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider shrink-0">Effective From</span>
                                        <span className="text-sm font-black text-slate-800 dark:text-white truncate">
                                            {new Date(selectedIncrementDetail.effective_date).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
                                        </span>
                                    </div>
                                </div>

                                <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-slate-800/70 text-slate-900 dark:text-slate-100 shadow-sm border-2 border-[#000000] min-w-0 overflow-hidden">
                                    <p className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider mb-1.5">Revision Reason</p>
                                    <p 
                                        className="text-sm font-medium text-slate-800 dark:text-slate-100 leading-relaxed break-words whitespace-pre-wrap min-w-0 max-w-full"
                                        style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
                                    >
                                        {selectedIncrementDetail.reason}
                                    </p>
                                </div>

                                <div className="pt-1 text-[10px] text-center text-slate-500 dark:text-slate-400 font-bold uppercase tracking-widest break-all">
                                    System ID: {selectedIncrementDetail.id}
                                </div>
                            </div>
                        ) : (
                            <div className="py-8 text-center text-slate-500 italic">No record data found.</div>
                        )}
                    </div>

                    <div className="dialog-footer !px-6 !py-4 border-t border-slate-200 dark:border-slate-800 flex justify-center bg-slate-50/80 dark:bg-slate-900/50 shrink-0">
                        <Button
                            type="button"
                            onClick={() => setIsViewingIncrement(false)}
                            className="w-full sm:w-auto min-w-[140px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold h-10 shadow-md transition-all border-none"
                        >
                            Close
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>

            {/* Offer Letter Download Dialog */}
            <Dialog open={isOfferLetterDialogOpen} onOpenChange={setIsOfferLetterDialogOpen}>
                <DialogContent className="sm:max-w-[500px] border-2 border-[#000000] rounded-3xl shadow-2xl">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2">
                            <FileText className="h-5 w-5 text-blue-600" />
                            Download Offer Letter
                        </DialogTitle>
                        <DialogDescription>
                            Please provide the required dates to generate the offer letter.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="letter_date" className="flex items-center gap-1">
                                Letter Date <span className="text-red-500">*</span>
                                <span className="text-xs text-muted-foreground font-normal">(required)</span>
                            </Label>
                            <Input
                                id="letter_date"
                                type="date"
                                value={offerLetterForm.letter_date}
                                onChange={(e) => setOfferLetterForm({ ...offerLetterForm, letter_date: e.target.value })}
                                className="w-full"
                                required
                            />
                            <p className="text-xs text-muted-foreground">
                                Letter creation date (YYYY-MM-DD)
                            </p>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="joining_date" className="flex items-center gap-1">
                                Joining Date <span className="text-red-500">*</span>
                                <span className="text-xs text-muted-foreground font-normal">(required)</span>
                            </Label>
                            <Input
                                id="joining_date"
                                type="date"
                                value={offerLetterForm.joining_date}
                                onChange={(e) => setOfferLetterForm({ ...offerLetterForm, joining_date: e.target.value })}
                                className="w-full"
                                min={offerLetterForm.letter_date || undefined}
                                required
                            />
                            <p className="text-xs text-muted-foreground">
                                Joining date (YYYY-MM-DD). Must be same or later than letter date.
                            </p>
                            {offerLetterForm.letter_date && offerLetterForm.joining_date &&
                                new Date(offerLetterForm.joining_date) < new Date(offerLetterForm.letter_date) && (
                                    <p className="text-xs text-red-500 flex items-center gap-1">
                                        <AlertCircle className="h-3 w-3" />
                                        Joining date must be same or later than letter date.
                                    </p>
                                )}
                        </div>
                    </div>
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setIsOfferLetterDialogOpen(false)}
                            disabled={isDownloadingOfferLetter}
                        >
                            Cancel
                        </Button>
                        <Button
                            onClick={handleDownloadOfferLetter}
                            disabled={isDownloadingOfferLetter || !offerLetterForm.letter_date || !offerLetterForm.joining_date}
                            className="bg-blue-600 hover:bg-blue-700"
                        >
                            {isDownloadingOfferLetter ? (
                                <>
                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                    Downloading...
                                </>
                            ) : (
                                <>
                                    <Download className="h-4 w-4 mr-2" />
                                    Download
                                </>
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog open={isGenerateSlipDialogOpen} onOpenChange={setIsGenerateSlipDialogOpen}>
                <DialogContent className="sm:max-w-[650px] md:max-w-[680px] p-0 overflow-hidden bg-white dark:bg-slate-900 border-2 border-[#000000] rounded-3xl shadow-2xl">
                    <div className="dialog-header bg-emerald-600 p-6 text-white text-center rounded-t-3xl relative">
                        <div className="absolute top-0 right-0 -mr-12 -mt-12 h-32 w-32 bg-white/10 rounded-full blur-2xl" />
                        <h2 className="text-2xl font-bold tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>Generate Salary Slip</h2>
                        <p className="mt-2 text-emerald-100 opacity-90 font-medium">Add manual deductions before generating</p>
                    </div>
                    <div className="p-6 sm:p-8 space-y-6">
                        {/* Other Deduction 1 */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Other Deduction 1 (Label)</Label>
                                <Input
                                    value={generateSlipForm.optional_deduction_1_label}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_1_label: e.target.value }))}
                                    placeholder="e.g. Gratuity"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Amount (₹)</Label>
                                <Input
                                    type="number"
                                    value={generateSlipForm.optional_deduction_1_amount}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_1_amount: e.target.value }))}
                                    placeholder="0"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                        </div>

                        {/* Other Deduction 2 */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Other Deduction 2 (Label)</Label>
                                <Input
                                    value={generateSlipForm.optional_deduction_2_label}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_2_label: e.target.value }))}
                                    placeholder="e.g. Insurance"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Amount (₹)</Label>
                                <Input
                                    type="number"
                                    value={generateSlipForm.optional_deduction_2_amount}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_2_amount: e.target.value }))}
                                    placeholder="0"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                        </div>

                        {/* Other Deduction 3 */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Other Deduction 3 (Label)</Label>
                                <Input
                                    value={generateSlipForm.optional_deduction_3_label}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_3_label: e.target.value }))}
                                    placeholder="e.g. Loan Recovery"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Amount (₹)</Label>
                                <Input
                                    type="number"
                                    value={generateSlipForm.optional_deduction_3_amount}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_3_amount: e.target.value }))}
                                    placeholder="0"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                        </div>

                        {/* Other Deduction 4 */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Other Deduction 4 (Label)</Label>
                                <Input
                                    value={generateSlipForm.optional_deduction_4_label}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_4_label: e.target.value }))}
                                    placeholder="e.g. Advance Recovery"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-sm font-bold text-slate-700 dark:text-slate-300">Amount (₹)</Label>
                                <Input
                                    type="number"
                                    value={generateSlipForm.optional_deduction_4_amount}
                                    onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, optional_deduction_4_amount: e.target.value }))}
                                    placeholder="0"
                                    className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000]"
                                />
                            </div>
                        </div>

                        {/* Leave Deduction */}
                        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <Label className="text-sm font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                                <Calendar className="h-4 w-4 text-emerald-600" />
                                Manual Leave Days Deduction
                            </Label>
                            <Input
                                type="number"
                                step="0.5"
                                value={generateSlipForm.manual_leave_days}
                                onChange={(e) => setGenerateSlipForm(prev => ({ ...prev, manual_leave_days: e.target.value }))}
                                placeholder="Number of days (e.g. 1.5)"
                                className="h-11 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-[#000000] w-full"
                            />
                            <p className="text-xs text-slate-500 mt-1">Leave deduction will be calculated automatically based on monthly gross.</p>
                        </div>
                    </div>

                    <div className="dialog-footer p-4 sm:p-6 bg-slate-50 dark:bg-slate-800/50 flex flex-wrap justify-end gap-2 sm:gap-3 rounded-b-3xl border-t border-slate-100 dark:border-slate-800">
                        <Button
                            variant="outline"
                            onClick={() => setIsGenerateSlipDialogOpen(false)}
                            className="h-11 px-4 sm:px-6 rounded-xl font-bold uppercase tracking-widest text-slate-500 text-xs sm:text-sm"
                            disabled={isGenerating || isSalarySlipSending}
                        >
                            Cancel
                        </Button>
                        <Button
                            variant="outline"
                            onClick={() => handleGenerateSlipAction('preview')}
                            className="h-11 px-4 sm:px-6 rounded-xl font-bold uppercase tracking-widest border-emerald-200 text-emerald-600 hover:bg-emerald-50 text-xs sm:text-sm"
                            disabled={isGenerating || isSalarySlipSending}
                        >
                            {isGenerating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <EyeIcon className="h-4 w-4 mr-2" />}
                            Preview
                        </Button>
                        {canViewAll && (
                            <Button
                                onClick={handleSendSlipFromDialog}
                                className="h-11 px-4 sm:px-6 rounded-xl font-bold uppercase tracking-widest bg-blue-600 hover:bg-blue-700 text-white shadow-lg shadow-blue-200 dark:shadow-none text-xs sm:text-sm"
                                disabled={isGenerating || isSalarySlipSending}
                            >
                                {isSalarySlipSending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                                Send
                            </Button>
                        )}
                        <Button
                            onClick={() => handleGenerateSlipAction('download')}
                            className="h-11 px-4 sm:px-6 rounded-xl font-bold uppercase tracking-widest bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg shadow-emerald-200 dark:shadow-none text-xs sm:text-sm"
                            disabled={isGenerating || isSalarySlipSending}
                        >
                            {isGenerating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
                            Download
                        </Button>
                    </div>
                </DialogContent>
            </Dialog>
            {/* Send Salary Slip Dialog removed — email is sent directly on button click */}

            {/* View Salary Slip Details Modal */}
            <Dialog open={Boolean(viewingSlipDetail)} onOpenChange={(open) => { if (!open) setViewingSlipDetail(null); }}>
                <DialogContent className="sm:max-w-[740px] w-[95vw] max-h-[90vh] flex flex-col p-0 overflow-hidden !border-2 !border-[#000000] !rounded-3xl shadow-2xl bg-white dark:bg-slate-900 [&>button]:text-slate-900">
                    {viewingSlipDetail && (() => {
                        const { slip, salaryDetails: slipSalary, rawSalaryDetails } = viewingSlipDetail;
                        const safeText = (value: unknown, fallback = 'N/A'): string => {
                            if (value === null || value === undefined) return fallback;
                            const str = String(value).trim();
                            if (!str || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') return fallback;
                            return str;
                        };
                        const formatSlipDateSafe = (value: unknown, fallback = 'N/A'): string => {
                            if (!value) return fallback;
                            const parsed = new Date(String(value));
                            if (isNaN(parsed.getTime())) return fallback;
                            return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
                        };

                        const periodLabel = `${months[(Number(slip.month) || 1) - 1] || `Month ${slip.month}`} ${slip.year}`;
                        const empName = safeText(slip.employee_name ?? employeeProfile?.name ?? userName);
                        const empId = safeText(slip.employee_id ?? employeeProfile?.employee_id ?? employeeProfile?.employeeId);
                        const empDesignation = safeText(slip.designation ?? employeeProfile?.designation);
                        const empDepartment = safeText(slip.department ?? employeeProfile?.department);
                        const empEmail = safeText(employeeProfile?.email ?? userEmail, '');

                        const rawAnnualCtc = slip.annual_ctc ?? rawSalaryDetails?.display_ctc_annual ?? slipSalary?.annualCtc ?? salaryData?.annualCtc ?? 0;
                        const grossEarnings = Number(slip.gross_salary ?? slipSalary?.monthlyGross ?? 0);
                        const netSelection = Number(slip.net_salary ?? 0);
                        const computedDeductions = grossEarnings > 0 && netSelection >= 0
                            ? Math.max(0, grossEarnings - netSelection)
                            : Number(slipSalary?.monthlyDeductions ?? 0);
                        const totalDeductions = Number(slip.total_deductions ?? computedDeductions);
                        const paymentModeDisplay = safeText(
                            slip.payment_mode ?? rawSalaryDetails?.payment_mode ?? slipSalary?.paymentMode ?? salaryData?.paymentMode,
                            'Bank Transfer'
                        ).replace(/_/g, ' ');

                        const earningsItems: Array<{ label: string; amount: number }> = Array.isArray(slip.earnings) && slip.earnings.length > 0
                            ? slip.earnings.map((e) => ({
                                label: safeText(e.name ?? e.label, 'Earning'),
                                amount: Number(e.amount ?? 0),
                            }))
                            : [
                                { label: 'Basic Salary', amount: Number(slip.basic_salary ?? slipSalary?.monthlyBasic ?? 0) },
                                { label: 'HRA', amount: Number(slip.hra ?? slipSalary?.hra ?? 0) },
                                { label: 'Special Allowance', amount: Number(slip.special_allowance ?? slipSalary?.specialAllowance ?? 0) },
                                { label: 'Medical Allowance', amount: Number(slip.medical_allowance ?? slipSalary?.medicalAllowance ?? 0) },
                                { label: 'Conveyance Allowance', amount: Number(slip.conveyance_allowance ?? slipSalary?.conveyanceAllowance ?? 0) },
                                { label: 'Other Allowance', amount: Number(slip.other_allowance ?? slipSalary?.otherAllowance ?? 0) },
                                { label: 'Variable Pay', amount: Number(slipSalary?.variablePay ?? 0) },
                            ].filter((item, idx) => idx < 3 || item.amount > 0);

                        const optionalDeductions: Array<{ label: string; amount: number }> = [1, 2, 3, 4]
                            .map((i) => ({
                                label: safeText(slip[`optional_deduction_${i}_label`], `Optional Deduction ${i}`),
                                amount: Number(slip[`optional_deduction_${i}_amount`] ?? 0),
                            }))
                            .filter((item) => item.amount > 0);

                        const deductionsItems: Array<{ label: string; amount: number }> = Array.isArray(slip.deductions) && slip.deductions.length > 0
                            ? slip.deductions.map((d) => ({
                                label: safeText(d.name ?? d.label, 'Deduction'),
                                amount: Number(d.amount ?? 0),
                            }))
                            : [
                                { label: 'Professional Tax', amount: Number(slip.professional_tax ?? slipSalary?.professionalTax ?? 0) },
                                { label: 'Provident Fund (EPF)', amount: Number(slip.pf_employee ?? slipSalary?.pfEmployee ?? 0) },
                                ...(Number(slip.other_deduction ?? slipSalary?.otherDeduction ?? 0) > 0
                                    ? [{ label: 'Other Deductions', amount: Number(slip.other_deduction ?? slipSalary?.otherDeduction ?? 0) }]
                                    : []),
                                ...(Number(slip.leave_deduction ?? 0) > 0
                                    ? [{ label: 'Leave Deduction', amount: Number(slip.leave_deduction ?? 0) }]
                                    : []),
                                ...optionalDeductions,
                            ];

                        const paymentStatusText = safeText(
                            slip.payment_status,
                            slip.email_sent ? 'Email Sent' : 'Ready'
                        );
                        const paymentReferenceText = safeText(
                            slip.payment_reference ?? slip.reference_number ?? slip.utr_number ?? slip.transaction_id ?? slip.ref_no,
                            'N/A'
                        );
                        const paymentDateText = formatSlipDateSafe(
                            slip.payment_date ?? slip.paid_at ?? slip.email_sent_at
                        );
                        const workingDaysVal = slip.working_days ?? slipSalary?.workingDays ?? salaryData?.workingDays;
                        const paidDaysVal = slip.paid_days;

                        return (
                            <>
                                <DialogHeader className="!bg-[#bae6fd] !text-slate-900 !px-6 !py-5 !pr-14 !border-b-2 !border-[#000000] !w-full relative shrink-0">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <DialogTitle className="text-xl font-bold tracking-tight flex items-center gap-2.5 !text-slate-900">
                                            <FileText className="h-5 w-5 text-indigo-600 shrink-0" />
                                            Salary Slip Details
                                        </DialogTitle>
                                        <Badge className="bg-indigo-600 text-white font-bold px-3 py-1 rounded-full">
                                            {periodLabel}
                                        </Badge>
                                    </div>
                                    <DialogDescription className="text-slate-700 font-semibold text-xs mt-1">
                                        Slip ID: #{slip.id} • Generated on {formatSlipDateSafe(slip.generated_at)}
                                    </DialogDescription>
                                </DialogHeader>

                                <div className="p-5 sm:p-6 space-y-5 overflow-y-auto overflow-x-hidden flex-1 min-h-0 min-w-0 bg-white dark:bg-slate-900">
                                    {isLoadingSlipDetail && (
                                        <div className="flex items-center gap-2 text-xs font-semibold text-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800">
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            Loading latest salary breakdown...
                                        </div>
                                    )}

                                    {/* A. Employee Information */}
                                    <div className="rounded-2xl border-2 border-[#000000] bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                                            Employee Information
                                        </h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                                            <div className="min-w-0">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Employee Name</span>
                                                <span className="font-bold text-slate-900 dark:text-white break-words">{empName}</span>
                                            </div>
                                            <div className="min-w-0">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Employee ID</span>
                                                <span className="font-bold text-slate-900 dark:text-white break-words">{empId}</span>
                                            </div>
                                            <div className="min-w-0">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Designation</span>
                                                <span className="font-bold text-slate-900 dark:text-white break-words">{empDesignation}</span>
                                            </div>
                                            <div className="min-w-0">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Department</span>
                                                <span className="font-bold text-slate-900 dark:text-white break-words">{empDepartment}</span>
                                            </div>
                                            {empEmail && (
                                                <div className="min-w-0 sm:col-span-2">
                                                    <span className="text-[11px] font-bold uppercase text-slate-500 block">Email</span>
                                                    <span className="font-semibold text-slate-800 dark:text-slate-200 break-all">{empEmail}</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* B. Salary Information */}
                                    <div className="rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 p-4 space-y-3">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                                            Salary Information
                                        </h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Annual CTC</span>
                                                <span className="font-black text-slate-900 dark:text-white tabular-nums">{formatCurrency(Number(rawAnnualCtc || 0))}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Monthly Gross Earnings</span>
                                                <span className="font-black text-slate-900 dark:text-white tabular-nums">{formatCurrency(grossEarnings)}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Net Selection</span>
                                                <span className="font-black text-emerald-700 dark:text-emerald-400 tabular-nums">{formatCurrency(netSelection)}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Payment Mode</span>
                                                <span className="font-bold text-slate-900 dark:text-white capitalize">{paymentModeDisplay}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Salary Period</span>
                                                <span className="font-bold text-slate-900 dark:text-white">{periodLabel}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Generated Date</span>
                                                <span className="font-bold text-slate-900 dark:text-white">{formatSlipDateSafe(slip.generated_at)}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Salary Slip ID</span>
                                                <span className="font-bold text-slate-900 dark:text-white">#{slip.id}</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* C. Payment Summary */}
                                    <div className="rounded-2xl border-2 border-[#000000] bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                                            Payment Summary
                                        </h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                                            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Gross Earnings</span>
                                                <span className="text-base font-black text-slate-900 dark:text-white tabular-nums">{formatCurrency(grossEarnings)}</span>
                                            </div>
                                            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3">
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Total Deductions</span>
                                                <span className="text-base font-black text-rose-600 dark:text-rose-400 tabular-nums">{formatCurrency(totalDeductions)}</span>
                                            </div>
                                            <div className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 p-3">
                                                <span className="text-[11px] font-bold uppercase text-emerald-700 dark:text-emerald-400 block">Net Selection</span>
                                                <span className="text-base font-black text-emerald-700 dark:text-emerald-400 tabular-nums">{formatCurrency(netSelection)}</span>
                                            </div>
                                        </div>
                                        {(workingDaysVal !== undefined || paidDaysVal !== undefined) && (
                                            <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                                                {workingDaysVal !== undefined && <span>Working Days: <strong>{String(workingDaysVal)}</strong></span>}
                                                {paidDaysVal !== undefined && <span>Paid Days: <strong>{String(paidDaysVal)}</strong></span>}
                                            </div>
                                        )}
                                    </div>

                                    {/* D & E. Earnings & Deductions Details */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-stretch">
                                        <div className="rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 p-4 flex flex-col justify-between">
                                            <div>
                                                <h4 className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-3">
                                                    Earnings Details
                                                </h4>
                                                <div className="space-y-2 text-sm">
                                                    {earningsItems.map((item, idx) => (
                                                        <div key={idx} className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                                                            <span className="font-semibold text-slate-700 dark:text-slate-300">{item.label}</span>
                                                            <span className="font-bold text-slate-900 dark:text-white tabular-nums">{formatCurrency(item.amount)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-200 dark:border-slate-700 text-sm">
                                                <span className="font-black uppercase text-xs text-slate-700 dark:text-slate-200">Gross Earnings</span>
                                                <span className="font-black text-slate-900 dark:text-white tabular-nums">{formatCurrency(grossEarnings)}</span>
                                            </div>
                                        </div>

                                        <div className="rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 p-4 flex flex-col justify-between">
                                            <div>
                                                <h4 className="text-xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-400 mb-3">
                                                    Deductions Details
                                                </h4>
                                                <div className="space-y-2 text-sm">
                                                    {deductionsItems.map((item, idx) => (
                                                        <div key={idx} className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800 last:border-0">
                                                            <span className="font-semibold text-slate-700 dark:text-slate-300">{item.label}</span>
                                                            <span className="font-bold text-rose-700 dark:text-rose-400 tabular-nums">-{formatCurrency(item.amount)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between pt-3 mt-3 border-t border-slate-200 dark:border-slate-700 text-sm">
                                                <span className="font-black uppercase text-xs text-slate-700 dark:text-slate-200">Total Deductions</span>
                                                <span className="font-black text-rose-700 dark:text-rose-400 tabular-nums">-{formatCurrency(totalDeductions)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* F. Payment Information */}
                                    <div className="rounded-2xl border-2 border-[#000000] bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
                                        <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                                            Payment Information
                                        </h4>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Payment Status</span>
                                                <span className="font-bold text-slate-900 dark:text-white">{paymentStatusText}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Payment Reference No.</span>
                                                <span className="font-bold text-slate-900 dark:text-white break-all">{paymentReferenceText}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Payment Date</span>
                                                <span className="font-bold text-slate-900 dark:text-white">{paymentDateText}</span>
                                            </div>
                                            <div>
                                                <span className="text-[11px] font-bold uppercase text-slate-500 block">Email Status</span>
                                                <span className="font-bold text-slate-900 dark:text-white">
                                                    {slip.email_sent
                                                        ? `Sent${slip.email_sent_at ? ` (${formatSlipDateSafe(slip.email_sent_at)})` : ''}`
                                                        : 'Not sent'}
                                                </span>
                                            </div>
                                            {slipSalary?.bankName && (
                                                <div>
                                                    <span className="text-[11px] font-bold uppercase text-slate-500 block">Bank Name</span>
                                                    <span className="font-bold text-slate-900 dark:text-white">{slipSalary.bankName}</span>
                                                </div>
                                            )}
                                            {slipSalary?.accountNumber && (
                                                <div>
                                                    <span className="text-[11px] font-bold uppercase text-slate-500 block">Account Number</span>
                                                    <span className="font-bold text-slate-900 dark:text-white">{maskData(slipSalary.accountNumber, 4)}</span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="dialog-footer !px-6 !py-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-900/50 shrink-0">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => handleDownloadSlip(slip.month, slip.year)}
                                        className="rounded-xl border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-bold h-10 px-5"
                                    >
                                        <Download className="h-4 w-4 mr-2" />
                                        Download PDF
                                    </Button>
                                    <Button
                                        type="button"
                                        onClick={() => setViewingSlipDetail(null)}
                                        className="min-w-[120px] rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold h-10 shadow-md transition-all border-none"
                                    >
                                        Close
                                    </Button>
                                </div>
                            </>
                        );
                    })()}
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default SalaryDetails;
