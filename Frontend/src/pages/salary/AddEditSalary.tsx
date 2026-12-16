import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { useAuth } from '@/contexts/AuthContext';
import { apiService, Employee } from '@/lib/api';
import { SalaryStructure, SalaryPreview } from '@/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import {
    Loader2, Save, Calculator, ArrowLeft,
    AlertTriangle, Calendar, TrendingUp, DollarSign, FileText, AlertCircle, RefreshCw, User, CheckCircle2
} from 'lucide-react';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// Parse optional numeric inputs: blank/whitespace defaults to 0, while invalid formats (e.g. "12..3") remain unparsed so Zod flags them
const parseOptionalNumber = (val: unknown) => {
    if (val === '' || val === null || val === undefined) return 0;
    if (typeof val === 'number') return Number.isNaN(val) ? val : val;
    if (typeof val === 'string') {
        const cleaned = val.replace(/\s/g, '');
        if (cleaned === '') return 0;
        const num = Number(cleaned);
        return Number.isNaN(num) ? val : num;
    }
    return val;
};

// Parse required numeric inputs: blank/whitespace stays undefined so required validation catches empty fields
const parseRequiredNumber = (val: unknown) => {
    if (val === '' || val === null || val === undefined) return undefined;
    if (typeof val === 'number') return Number.isNaN(val) ? undefined : val;
    if (typeof val === 'string') {
        const cleaned = val.replace(/\s/g, '');
        if (cleaned === '') return undefined;
        const num = Number(cleaned);
        return Number.isNaN(num) ? val : num;
    }
    return val;
};

const optionalNonNegativeNumber = (label: string) =>
    z.preprocess(
        parseOptionalNumber,
        z.number({ invalid_type_error: `Enter a valid number for ${label}` })
            .min(0, `${label} cannot be negative`)
            .optional()
            .default(0)
    );

// Mode-aware validation schema so inactive tab fields never block active tab submission
const createSalarySchema = (getActiveTab: () => 'auto' | 'manual') =>
    z.object({
        userId: z.string().min(1, 'Employee selection is required'),
        annualCtc: z.preprocess(
            parseRequiredNumber,
            z.number({ invalid_type_error: 'Enter a valid numeric Annual CTC' }).optional()
        ),
        variablePayType: z.enum(['none', 'percentage', 'fixed']),
        variablePayValue: optionalNonNegativeNumber('Variable Pay'),
        workingDays: z.preprocess(
            parseRequiredNumber,
            z.number({ invalid_type_error: 'Enter a valid number for Working Days' }).optional()
        ),
        pfType: z.enum(['none', 'fixed', 'percentage']).default('none'),
        pfValue: optionalNonNegativeNumber('PF Value'),
        // Bank & Statutory Details (optional)
        uanNumber: z.string().optional().or(z.literal('')).default(''),
        pfNo: z.string().optional().or(z.literal('')).default(''),
        bankName: z.string().optional().or(z.literal('')).default(''),
        bankAccount: z.string().optional().or(z.literal('')).default(''),
        ifscCode: z.string().optional().or(z.literal('')).default(''),
        paymentMode: z.string().default('Bank Transfer'),
        // Manual Entry Fields (Annual)
        basicAnnual: z.preprocess(
            parseRequiredNumber,
            z.number({ invalid_type_error: 'Enter a valid numeric Basic Annual amount' }).optional()
        ),
        hraAnnual: optionalNonNegativeNumber('HRA Annual'),
        specialAllowanceAnnual: optionalNonNegativeNumber('Special Allowance'),
        conveyanceAnnual: optionalNonNegativeNumber('Conveyance'),
        medicalAllowanceAnnual: optionalNonNegativeNumber('Medical Allowance'),
        otherAllowanceAnnual: optionalNonNegativeNumber('Other Allowance'),
        professionalTaxAnnual: optionalNonNegativeNumber('Professional Tax'),
        otherDeductionAnnual: optionalNonNegativeNumber('Other Deduction'),
        pfAnnual: optionalNonNegativeNumber('PF Annual'),
        variablePayAnnual: optionalNonNegativeNumber('Variable Pay Annual'),
        // Decoupled Manual Mode Fields
        manualWorkingDays: z.preprocess(
            parseRequiredNumber,
            z.number({ invalid_type_error: 'Enter a valid number for Working Days' }).optional()
        ),
        manualPfType: z.enum(['none', 'fixed', 'percentage']).default('none'),
        manualPfValue: optionalNonNegativeNumber('PF Value'),
        manualVariablePayType: z.enum(['none', 'percentage', 'fixed']).default('none'),
        manualVariablePayValue: optionalNonNegativeNumber('Variable Pay'),
    }).superRefine((data, ctx) => {
        const mode = getActiveTab();

        if (mode === 'auto') {
            if (data.annualCtc === undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['annualCtc'],
                    message: 'Annual CTC is required',
                });
            } else if (data.annualCtc <= 0) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['annualCtc'],
                    message: 'Annual CTC must be greater than 0',
                });
            }

            if (data.workingDays === undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['workingDays'],
                    message: 'Working Days is required',
                });
            } else if (data.workingDays < 1) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['workingDays'],
                    message: 'Working Days must be at least 1',
                });
            } else if (data.workingDays > 31) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['workingDays'],
                    message: 'Working Days cannot exceed 31',
                });
            }

            if (data.pfType === 'percentage' && data.pfValue > 100) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['pfValue'],
                    message: 'PF percentage cannot exceed 100%',
                });
            }

            if (data.annualCtc !== undefined && data.annualCtc > 0) {
                if (data.variablePayType === 'percentage' && data.variablePayValue > 50) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['variablePayValue'],
                        message: 'Variable pay cannot exceed 50% of CTC',
                    });
                }
                if (data.variablePayType === 'fixed' && data.variablePayValue > data.annualCtc * 0.5) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['variablePayValue'],
                        message: 'Variable pay cannot exceed 50% of CTC',
                    });
                }
            }
        } else {
            if (data.basicAnnual === undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['basicAnnual'],
                    message: 'Basic Annual is required',
                });
            } else if (data.basicAnnual <= 0) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['basicAnnual'],
                    message: 'Basic Annual must be greater than 0',
                });
            }

            if (data.manualWorkingDays === undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['manualWorkingDays'],
                    message: 'Working Days is required',
                });
            } else if (data.manualWorkingDays < 1) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['manualWorkingDays'],
                    message: 'Working Days must be at least 1',
                });
            } else if (data.manualWorkingDays > 31) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['manualWorkingDays'],
                    message: 'Working Days cannot exceed 31',
                });
            }

            if (data.manualPfType === 'percentage' && data.manualPfValue > 100) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['manualPfValue'],
                    message: 'PF percentage cannot exceed 100%',
                });
            }

            if (data.manualVariablePayType === 'percentage' && data.manualVariablePayValue > 100) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['manualVariablePayValue'],
                    message: 'Variable pay percentage cannot exceed 100%',
                });
            }
        }
    });

const REQUIRED_NUMERIC_FIELDS = new Set<string>([
    'annualCtc',
    'workingDays',
    'basicAnnual',
    'manualWorkingDays',
]);

// Helper for component logic
const parseNumber = (val: any) => {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') {
        const num = parseFloat(val.replace(/\s/g, ''));
        return isNaN(num) ? 0 : num;
    }
    return 0;
};

type SalaryFormValues = z.infer<ReturnType<typeof createSalarySchema>>;

// ── Controlled numeric input ──────────────────────────────────────────────────
// Keeps the raw string visible while the user types (so they can type "1800"
// digit-by-digit without the field going blank), then commits the parsed number
// to React Hook Form on every keystroke.
interface NumericInputProps {
    value: number;
    onChange: (val: number) => void;
    onBlur: () => void;
    placeholder?: string;
    disabled?: boolean;
    className?: string;
    style?: React.CSSProperties;
    inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
}
const NumericInput: React.FC<NumericInputProps> = ({
    value, onChange, onBlur, placeholder, disabled, className, style, inputMode,
}) => {
    const [raw, setRaw] = React.useState(value !== 0 ? String(value) : '');

    // Sync when the form resets / external value changes
    React.useEffect(() => {
        setRaw(value !== 0 ? String(value) : '');
    }, [value]);

    return (
        <Input
            type="text"
            inputMode={inputMode ?? 'decimal'}
            className={className}
            style={style}
            placeholder={placeholder}
            disabled={disabled}
            value={raw}
            onChange={(e) => {
                const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                setRaw(cleaned);
                const num = parseFloat(cleaned);
                onChange(isNaN(num) ? 0 : num);
            }}
            onFocus={(e) => { if (e.target.value === '0') setRaw(''); }}
            onBlur={() => {
                if (raw === '' || raw === '.') {
                    setRaw('');
                    onChange(0);
                }
                onBlur();
            }}
        />
    );
};
// ─────────────────────────────────────────────────────────────────────────────

const AddEditSalary = () => {

    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const { toast } = useToast();
    const { user } = useAuth();

    const userIdParam = searchParams.get('userId');
    const existingName = searchParams.get('name');

    const [employees, setEmployees] = useState<Employee[]>([]);
    const [selectedEmployee, setSelectedEmployee] = useState<Employee | null>(null);
    const userRole = user?.role?.toLowerCase();
    const [previewData, setPreviewData] = useState<SalaryPreview | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isCalculating, setIsCalculating] = useState(false);
    const [existingSalary, setExistingSalary] = useState<SalaryStructure | null>(null);
    const [activeTab, setActiveTab] = useState<"auto" | "manual">("auto");
    const activeTabRef = useRef<"auto" | "manual">(activeTab);
    activeTabRef.current = activeTab;

    const salarySchema = useMemo(
        () => createSalarySchema(() => activeTabRef.current),
        []
    );

    // Helper to clear 0 on focus; keep empty required fields unmasked and restore 0 for optional fields
    const handleNumericFocus = (e: React.FocusEvent<HTMLInputElement>) => {
        if (e.target.value === '0') {
            e.target.value = '';
        }
    };

    const handleNumericBlur = (e: React.FocusEvent<HTMLInputElement>, fieldName: keyof SalaryFormValues) => {
        if (e.target.value.trim() === '') {
            if (REQUIRED_NUMERIC_FIELDS.has(fieldName)) {
                form.trigger(fieldName);
            } else {
                e.target.value = '0';
                form.setValue(fieldName, 0, { shouldValidate: true });
            }
        } else {
            form.trigger(fieldName);
        }
    };

    const form = useForm<SalaryFormValues>({
        resolver: zodResolver(salarySchema),
        mode: 'onChange',
        reValidateMode: 'onChange',
        shouldUnregister: false,
        defaultValues: {
            userId: userIdParam || '',
            annualCtc: 0,
            variablePayType: 'none',
            variablePayValue: 0,
            workingDays: 22,
            pfType: 'none',
            pfValue: 0,
            uanNumber: '',
            pfNo: '',
            bankName: '',
            bankAccount: '',
            ifscCode: '',
            paymentMode: 'Bank Transfer',
            basicAnnual: 0,
            hraAnnual: 0,
            specialAllowanceAnnual: 0,
            conveyanceAnnual: 0,
            medicalAllowanceAnnual: 0,
            otherAllowanceAnnual: 0,
            professionalTaxAnnual: 0,
            otherDeductionAnnual: 0,
            pfAnnual: 0,
            variablePayAnnual: 0,
            manualWorkingDays: 22,
            manualPfType: 'none',
            manualPfValue: 0,
            manualVariablePayType: 'none',
            manualVariablePayValue: 0,
        }
    });

    const watchUserId = form.watch('userId');
    const watchCtc = form.watch('annualCtc');
    const watchVarType = form.watch('variablePayType');
    const watchVarValue = form.watch('variablePayValue');
    const watchWorkingDays = form.watch('workingDays');
    const watchPfType = form.watch('pfType');
    const watchPfValue = form.watch('pfValue');
    const watchPfNo = form.watch('pfNo');

    // Manual Watchers
    const watchManualWorkingDays = form.watch('manualWorkingDays');
    const watchManualPfType = form.watch('manualPfType');
    const watchManualPfValue = form.watch('manualPfValue');
    const watchManualVarType = form.watch('manualVariablePayType');
    const watchManualVarValue = form.watch('manualVariablePayValue');

    useEffect(() => {
        loadEmployees();
        if (userIdParam && userIdParam !== 'undefined') {
            loadExistingSalary(userIdParam);
        }
    }, [userIdParam]);

    // Update selected employee when watchUserId changes and pre-fill salary if available
    useEffect(() => {
        const fetchEmployeeDetails = async () => {
            if (watchUserId && employees.length > 0) {
                const emp = employees.find(e => String(e.id) === watchUserId);
                if (emp) {
                    setSelectedEmployee(emp);


                    // Load existing salary for this user if we're not already loading it from userIdParam
                    if (!existingSalary || String(existingSalary.userId) !== watchUserId) {
                        loadExistingSalary(watchUserId);
                    }
                }
            } else if (!watchUserId) {
                // Clear selection when no user is selected
                setSelectedEmployee(null);
            }
        };

        fetchEmployeeDetails();
    }, [watchUserId, employees]);




    const watchBasicAnn = form.watch('basicAnnual');
    const watchHraAnn = form.watch('hraAnnual');
    const watchSpecialAnn = form.watch('specialAllowanceAnnual');
    const watchPFAnn = form.watch('pfAnnual');
    const watchVarPayAnn = form.watch('variablePayAnnual');
    const watchConveyanceAnn = form.watch('conveyanceAnnual');
    const watchMedicalAnn = form.watch('medicalAllowanceAnnual');
    const watchOtherAnn = form.watch('otherAllowanceAnnual');
    const watchPTAnn = form.watch('professionalTaxAnnual');
    const watchDeductionAnn = form.watch('otherDeductionAnnual');

    // CTC = earnings side only (Basic + HRA + Special + Conveyance + Medical + Other + Variable).
    // PF, PT, and other deductions are NOT part of CTC earnings — they are subtracted from gross pay.
    const totalCalculatedManualCTC = (parseNumber(watchBasicAnn) || 0) + (parseNumber(watchHraAnn) || 0) + (parseNumber(watchSpecialAnn) || 0) +
        (parseNumber(watchConveyanceAnn) || 0) + (parseNumber(watchMedicalAnn) || 0) + (parseNumber(watchOtherAnn) || 0) +
        (parseNumber(watchVarPayAnn) || 0);


    const manualCtcDifference = parseNumber(watchCtc) - totalCalculatedManualCTC;

    // Guided mode auto-calculation
    useEffect(() => {
        if (activeTab !== "auto") return;
        const timer = setTimeout(() => {
            if (parseNumber(watchCtc) > 0) {
                handleCalculatePreview();
            }
        }, 400);
        return () => clearTimeout(timer);
    }, [watchCtc, watchVarType, watchVarValue, watchWorkingDays, watchPfType, watchPfValue, watchPfNo, activeTab]);

    // Manual mode auto-calculation — completely separate from guided mode
    useEffect(() => {
        if (activeTab !== "manual") return;
        const timer = setTimeout(() => {
            handleCalculatePreview();
        }, 400);
        return () => clearTimeout(timer);
    }, [
        watchBasicAnn, watchHraAnn, watchSpecialAnn, watchPFAnn,
        watchVarPayAnn, watchConveyanceAnn, watchMedicalAnn, watchOtherAnn,
        watchPTAnn, watchDeductionAnn,
        watchManualWorkingDays, watchManualPfType, watchManualPfValue,
        watchManualVarType, watchManualVarValue, watchPfNo, activeTab
    ]);

    // Note: Automatic syncing between Guided and Manual modes has been removed to keep modes separate.




    const loadEmployees = async () => {
        try {
            const data = await apiService.getEmployees();
            setEmployees(data || []);

            // If we have a userIdParam, immediately set the selected employee and fetch full details
            if (userIdParam && data && data.length > 0) {
                const emp = data.find((e: Employee) => String(e.id) === userIdParam);
                if (emp) {
                    setSelectedEmployee(emp);
                } else if (existingName) {
                    // Fallback: create minimal employee object from URL params
                    setSelectedEmployee({
                        id: userIdParam,
                        name: existingName,
                        employee_id: '',
                        department: '',
                        role: 'employee',
                        email: '',
                        status: 'active',
                        created_at: '',
                        updated_at: ''
                    });
                }
            }
        } catch (error) {
            console.error('Failed to load employees', error);

            // If API fails but we have existingName from URL, still create a minimal employee object
            if (userIdParam && existingName) {
                setSelectedEmployee({
                    id: userIdParam,
                    name: existingName,
                    employee_id: '',
                    department: '',
                    role: 'employee',
                    email: '',
                    status: 'active',
                    created_at: '',
                    updated_at: ''
                });
            }
        }
    };

    // syncManualFieldsFromPreview removed — modes are fully decoupled.

    const handleCalculatePreview = async (
        ctc = watchCtc,
        vType = watchVarType,
        vValue = watchVarValue
    ) => {
        const isManual = activeTab === "manual";

        const ctcVal = parseNumber(ctc);
        const vValueVal = parseNumber(vValue);

        if (!isManual && (!ctcVal || ctcVal <= 0)) {
            setPreviewData(null);
            return;
        }

        setIsCalculating(true);
        try {


            if (isManual) {
                const values = form.getValues();
                const basic = Math.round(parseNumber(values.basicAnnual || 0) / 12);
                const hra = Math.round(parseNumber(values.hraAnnual || 0) / 12);
                const special = Math.round(parseNumber(values.specialAllowanceAnnual || 0) / 12);
                const medical = Math.round(parseNumber(values.medicalAllowanceAnnual || 0) / 12);
                const conveyance = Math.round(parseNumber(values.conveyanceAnnual || 0) / 12);
                const other = Math.round(parseNumber(values.otherAllowanceAnnual || 0) / 12);

                // Professional Tax (PT): Use standard 200/month, 300 in Feb
                const ptAnnual = parseNumber(values.professionalTaxAnnual || 0);
                const currentMonth = new Date().getMonth(); // 0-indexed
                let pt: number;
                if (ptAnnual >= 2400 && ptAnnual <= 2500) {
                    // Standard PT: 200/month except February = 300
                    pt = (currentMonth === 1) ? 300 : 200;
                } else {
                    pt = Math.round(ptAnnual / 12);
                }
                const otherDed = Math.round(parseNumber(values.otherDeductionAnnual || 0) / 12);

                // PF Calculation for Manual Mode
                // IMPORTANT: pfEmp = employee contribution; pfEmpr = employer contribution
                // These are SEPARATE — do NOT double-count them.
                const manualPfType = values.manualPfType;
                const manualPfValue = parseNumber(values.manualPfValue);
                let pfEmp = 0;   // employee's share (deducted from gross pay)
                let pfEmpr = 0;  // employer's share (added to CTC cost, NOT deducted from pay)

                if (manualPfType === 'fixed') {
                    // manualPfValue = per-side monthly amount (e.g. 1800)
                    pfEmp = manualPfValue;
                    pfEmpr = manualPfValue;
                } else if (manualPfType === 'percentage') {
                    // percentage of monthly basic
                    pfEmp = Math.round(basic * (manualPfValue / 100));
                    pfEmpr = Math.round(basic * (manualPfValue / 100));
                } else {
                    // manualPfType === 'none': No PF — both sides are zero.
                    // We do NOT fall back to pfAnnual here; that field is for legacy/guided data.
                    pfEmp = 0;
                    pfEmpr = 0;
                }

                // Variable Pay for Manual Mode
                const mVarType = values.manualVariablePayType;
                const mVarValue = parseNumber(values.manualVariablePayValue);
                const annualGrossForVar = (basic + hra + special + medical + conveyance + other) * 12;
                let annualVarPay = 0;
                if (mVarType === 'percentage') {
                    annualVarPay = Math.round(annualGrossForVar * (mVarValue / 100));
                } else if (mVarType === 'fixed') {
                    annualVarPay = Math.round(mVarValue);
                } else {
                    annualVarPay = Math.round(parseNumber(values.variablePayAnnual || 0));
                }
                const monthlyVarPay = Math.round(annualVarPay / 12);

                const monthlyGross = basic + hra + special + medical + conveyance + other;

                // Annual CTC = components only (PF is NOT added to CTC — it is a deduction from pay)
                const calculatedAnnualCtc = monthlyGross * 12 + annualVarPay;

                // PF (employee share) + PT + Other Deductions are subtracted from Monthly Gross
                const monthlyDeductions = pfEmp + pt + otherDed;
                const monthlyInHand = monthlyGross - monthlyDeductions;

                setPreviewData({
                    annualCtc: calculatedAnnualCtc,
                    annualBasic: basic * 12,
                    monthlyBasic: basic,
                    hra,
                    specialAllowance: special,
                    medicalAllowance: medical,
                    conveyanceAllowance: conveyance,
                    otherAllowance: other,
                    pfEmployer: pfEmpr,
                    pfEmployee: pfEmp,
                    professionalTax: pt,
                    variablePay: annualVarPay,
                    monthlyGross,
                    monthlyDeductions,
                    otherDeduction: otherDed,
                    monthlyInHand,
                });
            } else {
                // Try API call first, then fallback to local calculation
                try {
                    // Pass PF settings so the API generates the correct PF components
                    const currentPfType = form.getValues('pfType');
                    const currentPfValue = parseNumber(form.getValues('pfValue'));
                    const data = await apiService.calculateSalaryPreview(ctcVal, vType, vValueVal, currentPfType, currentPfValue);

                    // Robust mapping from API response (handling both snake_case, camelCase, and annual/monthly variations)
                    const monthlyBasic = data.monthly_basic || data.monthlyBasic || (data.basic_annual ? data.basic_annual / 12 : 0);
                    const hra = data.hra || (data.hra_annual ? data.hra_annual / 12 : (data.monthly_hra || 0));
                    const specialAllowance = data.special_allowance || data.specialAllowance || (data.special_allowance_annual ? data.special_allowance_annual / 12 : 0);
                    const medicalAllowance = data.medical_allowance || data.medicalAllowance || (data.medical_allowance_annual ? data.medical_allowance_annual / 12 : 0);
                    const conveyanceAllowance = data.conveyance_allowance || data.conveyanceAllowance || (data.conveyance_annual ? data.conveyance_annual / 12 : 0);
                    const otherAllowance = data.other_allowance || data.otherAllowance || (data.other_allowance_annual ? data.other_allowance_annual / 12 : 0);

                    // PF: pf_annual = EMPLOYEE-SIDE annual PF only
                    // pfEmployer must come from a dedicated employer field.
                    // If pfType is 'none', both sides must be 0 — never auto-generate 12%.
                    const guidedPfType = form.getValues('pfType');
                    const guidedPfValue = parseNumber(form.getValues('pfValue'));
                    let pfEmployee = 0;
                    let pfEmployer = 0;
                    if (guidedPfType === 'none') {
                        // User explicitly opted out of PF
                        pfEmployee = 0;
                        pfEmployer = 0;
                    } else if (data.pf_employee != null) {
                        pfEmployee = data.pf_employee;
                        pfEmployer =
                            data.pf_employer_annual != null ? data.pf_employer_annual / 12
                                : data.pf_employer != null ? data.pf_employer
                                    : pfEmployee;
                    } else if (data.pf_annual != null) {
                        pfEmployee = data.pf_annual / 12;
                        pfEmployer =
                            data.pf_employer_annual != null ? data.pf_employer_annual / 12
                                : data.pf_employer != null ? data.pf_employer
                                    : pfEmployee;
                    } else if (guidedPfType === 'fixed') {
                        // API didn't return PF data; compute from the user-entered value
                        pfEmployee = guidedPfValue;
                        pfEmployer = guidedPfValue;
                    } else if (guidedPfType === 'percentage') {
                        pfEmployee = Math.round(monthlyBasic * (guidedPfValue / 100));
                        pfEmployer = pfEmployee;
                    }

                    const currentMonth = new Date().getMonth(); // 0-indexed, Jan=0, Feb=1
                    const professionalTax = currentMonth === 1
                        ? (data.feb_monthly_prof_tax || data.feb_monthly_professional_tax || 300)
                        : (data.other_monthly_prof_tax || data.other_monthly_professional_tax || data.monthly_professional_tax || data.professionalTax || 200);
                    const otherDeduction = data.other_deduction || data.otherDeduction || (data.other_deduction_annual ? data.other_deduction_annual / 12 : 0);

                    const currentAnnualCtc = data.package_ctc_annual || data.annualCtc || (data.ctc_annual || ctcVal);

                    // Special Allowance: use API value directly, or balance as last resort
                    const calculatedSpecial = specialAllowance ||
                        Math.max(0, (currentAnnualCtc / 12 - (data.variable_pay_annual || 0) / 12) -
                            (monthlyBasic + hra + (medicalAllowance || 0) + (conveyanceAllowance || 0) + (otherAllowance || 0) + (pfEmployer || 0)));

                    // Monthly Gross = Annual CTC / 12
                    // This is the correct definition: Monthly Gross is what the employee earns per month
                    // before any deductions, and equals Annual CTC divided by 12.
                    const monthlyGross = Math.round(currentAnnualCtc / 12);

                    // Deductions = PT + Employee PF + Other (NOT employer PF — that's a CTC item, not deducted from pay)
                    const totalMonthlyDeductions = professionalTax + otherDeduction + pfEmployee;

                    // Estimated In-Hand = Monthly Gross - All Deductions
                    // Always compute from monthlyGross so it stays consistent with the CTC definition
                    const monthlyInHand = Math.max(0, monthlyGross - totalMonthlyDeductions);
                    const annualCtc = currentAnnualCtc;

                    setPreviewData({
                        ...data,
                        monthlyBasic,
                        hra,
                        specialAllowance: calculatedSpecial || specialAllowance,
                        medicalAllowance,
                        conveyanceAllowance,
                        otherAllowance,
                        pfEmployer,
                        pfEmployee,
                        professionalTax,
                        otherDeduction,
                        variablePay: data.variable_pay || data.variablePay || (data.variable_pay_annual || 0),
                        monthlyGross,
                        monthlyDeductions: totalMonthlyDeductions,
                        monthlyInHand,
                        annualCtc,
                        annualBasic: data.annualBasic || (monthlyBasic * 12),
                        pfNo: form.getValues('pfNo')
                    });
                } catch (error) {
                    console.warn('API calculation failed, using fallback:', error);
                    // Get current month to handle Feb PT exception
                    const currentMonth = new Date().getMonth(); // 0-indexed, Jan=0, Feb=1
                    const monthlyPt = currentMonth === 1 ? 300 : 200;
                    const annualPt = 2500; // Total per year (200 * 11 + 300)

                    const monthlyCtc = Math.round(ctcVal / 12);
                    const monthlyBasic = Math.round(monthlyCtc * 0.5);
                    const monthlyHra = Math.round(monthlyBasic * 0.5);
                    const monthlyMedical = 1100;
                    const monthlyConveyance = 1250;
                    const monthlyOtherAllowance = 250;

                    // PF fallback — always read pfType/pfValue from the guided form fields.
                    // NEVER auto-generate 12% when pfType is 'none'.
                    const currentPfType = form.getValues('pfType');
                    const currentPfValue = parseNumber(form.getValues('pfValue'));
                    let monthlyPfOneSide = 0;
                    if (currentPfType === 'percentage') {
                        monthlyPfOneSide = Math.round(monthlyBasic * (currentPfValue / 100));
                    } else if (currentPfType === 'fixed') {
                        monthlyPfOneSide = currentPfValue;
                    } else {
                        // 'none' — no PF
                        monthlyPfOneSide = 0;
                    }

                    // Special Allowance balance calculation
                    const monthlyVariable = (vType === 'percentage' ? (ctcVal * (vValueVal / 100)) : vValueVal) / 12;
                    // Balance against CTC: CTC = MonthlyFixedCtc + MonthlyVariable
                    // MonthlyFixedCtc = Basic + HRA + Medical + Conveyance + Other + PF_Empr + Special
                    const monthlySpecial = Math.max(0, monthlyCtc - (monthlyBasic + monthlyHra + monthlyMedical + monthlyConveyance + monthlyOtherAllowance + monthlyPfOneSide + monthlyVariable));

                    // Monthly Gross = Annual CTC / 12 (consistent definition)
                    const monthlyGross = monthlyCtc;
                    const monthlyDeductions = monthlyPt + monthlyPfOneSide;
                    const monthlyInHand = Math.max(0, monthlyGross - monthlyDeductions);

                    setPreviewData({
                        annualCtc: ctcVal,
                        annualBasic: monthlyBasic * 12,
                        monthlyBasic,
                        hra: monthlyHra,
                        specialAllowance: monthlySpecial,
                        medicalAllowance: monthlyMedical,
                        conveyanceAllowance: monthlyConveyance,
                        otherAllowance: monthlyOtherAllowance,
                        pfEmployer: monthlyPfOneSide,
                        pfEmployee: monthlyPfOneSide,
                        professionalTax: monthlyPt,
                        variablePay: vType === 'percentage' ? ctcVal * (vValueVal / 100) : vValueVal,
                        monthlyGross,
                        monthlyDeductions,
                        otherDeduction: 0,
                        monthlyInHand,
                        pfNo: form.getValues('pfNo')
                    });
                }
            }
        } catch (error) {
            console.error('Failed to calculate preview');
        } finally {
            setIsCalculating(false);
        }
    };

    const loadExistingSalary = async (uid: string) => {
        try {
            setIsLoading(true);

            // Fetch existing salary data from Salary API
            const data = await apiService.getSalaryDetails(uid);

            if (data) {
                setExistingSalary(data);

                // Map backend response to form values
                // IMPORTANT: Guided mode fields and Manual mode fields are FULLY SEPARATE.
                // Guided mode uses: annualCtc, variablePayType, variablePayValue, workingDays, pfType, pfValue
                // Manual mode uses: basicAnnual, hraAnnual, ... (component fields), manualPfType, manualPfValue, manualWorkingDays, manualVariablePayType, manualVariablePayValue
                // They are populated independently and NEVER synchronized.
                form.reset({
                    userId: uid,

                    // ── GUIDED MODE FIELDS ───────────────────────────────────────
                    annualCtc: data.annualCtc || 0,
                    // PF for guided mode (employer-side)
                    pfType: data.employer_pf_percentage ? 'percentage' : (data.pfEmployer > 0 ? 'fixed' : 'none'),
                    pfValue: data.employer_pf_percentage || data.pfEmployer || 0,
                    // Variable pay for guided mode
                    variablePayType: data.variablePayType || 'none',
                    variablePayValue: data.variablePayValue || 0,
                    // Working days for guided mode
                    workingDays: data.workingDays || 22,

                    // ── MANUAL MODE FIELDS ───────────────────────────────────────
                    // Restore saved PF config so the deduction is preserved on edit.
                    // Priority: percentage > fixed > none.
                    manualPfType: data.employer_pf_percentage
                        ? 'percentage'
                        : (data.pf_annual != null && data.pf_annual > 0 ? 'fixed' : 'none'),
                    manualPfValue: data.employer_pf_percentage
                        ? data.employer_pf_percentage
                        : (data.pf_annual != null && data.pf_annual > 0 ? data.pf_annual / 12 : 0),
                    manualVariablePayType: data.variable_pay_type || 'none',
                    manualVariablePayValue: data.variable_pay || 0,
                    manualWorkingDays: data.working_days_per_month || 22,

                    // Manual component fields: restore from backend annual values
                    basicAnnual: (data.monthlyBasic || 0) * 12,
                    hraAnnual: (data.hra || 0) * 12,
                    // pfAnnual stores EMPLOYEE-ONLY annual PF (e.g. 36000)
                    pfAnnual: (data.pfEmployee || 0) * 12,
                    // PT: restore as annual; standard 2500/yr stored as 2500
                    professionalTaxAnnual: (data.professionalTax || 0) >= 200 && (data.professionalTax || 0) <= 300
                        ? 2500
                        : (data.professionalTax || 0) * 12,
                    specialAllowanceAnnual: (data.specialAllowance || 0) * 12,
                    conveyanceAnnual: (data.conveyanceAllowance || 0) * 12,
                    medicalAllowanceAnnual: (data.medicalAllowance || 0) * 12,
                    otherAllowanceAnnual: (data.otherAllowance || 0) * 12,
                    otherDeductionAnnual: (data.otherDeduction || 0) * 12,
                    variablePayAnnual: data.variablePay || 0,

                    // ── SHARED FIELDS ────────────────────────────────────────────
                    uanNumber: data.uanNumber || '',
                    pfNo: data.pfNumber || '',
                    bankName: data.bankName || '',
                    bankAccount: data.accountNumber || '',
                    ifscCode: data.ifscCode || '',
                    paymentMode: data.paymentMode || 'Bank Transfer',
                });

                // Set selected employee if employees are loaded
                if (employees.length > 0) {
                    const emp = employees.find((e: Employee) => String(e.id) === uid);
                    if (emp) {
                        setSelectedEmployee(emp);
                    }
                }

                // Trigger preview calculation after form reset
                setTimeout(() => {
                    handleCalculatePreview();
                }, 100);
            }
        } catch (error) {
            console.error('Failed to load salary details:', error);
            // Don't show error toast if it's a 404 (salary doesn't exist yet)
            if (error && typeof error === 'object' && 'message' in error) {
                const errMsg = (error as Error).message;
                if (!errMsg.includes('404') && !errMsg.includes('not found')) {
                    toast({
                        title: "Error",
                        description: "Failed to load existing salary details.",
                        variant: "destructive"
                    });
                }
            }
        } finally {
            setIsLoading(false);
        }
    };

    const onSubmit = async (data: SalaryFormValues) => {
        try {
            setIsLoading(true);

            const userIdInt = parseInt(data.userId);

            // Shared PF Payload Logic (applies to both modes)
            const pfPayload: Record<string, any> = {};
            if (data.pfType === 'percentage') {
                pfPayload.employer_pf_percentage = parseNumber(data.pfValue);
            } else if (data.pfType === 'fixed') {
                // pf_annual = employee PF annual only; pfValue is the monthly per-side amount
                pfPayload.pf_annual = parseNumber(data.pfValue) * 12;
            }
            // If pfType is 'none', pfPayload remains empty {} so neither field is sent.

            if (activeTab === "manual") {
                // PF Payload for Manual Mode
                // 'none'       → pf_annual: null, employer_pf_percentage: null  (PF absent)
                // 'fixed'      → pf_annual: value * 12, employer_pf_percentage: null
                // 'percentage' → employer_pf_percentage: value (pf_annual omitted — backend derives it)
                const mPfPayload: Record<string, any> = {};
                if (data.manualPfType === 'percentage') {
                    mPfPayload.employer_pf_percentage = parseNumber(data.manualPfValue);
                    // Do NOT include pf_annual for percentage mode — backend computes it from the percentage
                } else if (data.manualPfType === 'fixed') {
                    // pf_annual = employee PF annual only; manualPfValue is monthly per-side
                    mPfPayload.pf_annual = parseNumber(data.manualPfValue) * 12;
                    mPfPayload.employer_pf_percentage = null;
                } else {
                    // 'none' — PF is not applicable; send null for both fields
                    mPfPayload.pf_annual = null;
                    mPfPayload.employer_pf_percentage = null;
                }

                // Calculate variable pay for manual mode
                const calculatedVariablePay = data.manualVariablePayType === 'percentage'
                    ? ((data.basicAnnual || 0) + (data.hraAnnual || 0) + (data.specialAllowanceAnnual || 0) +
                        (data.conveyanceAnnual || 0) + (data.medicalAllowanceAnnual || 0) + (data.otherAllowanceAnnual || 0)) * (data.manualVariablePayValue / 100)
                    : data.manualVariablePayType === 'fixed'
                        ? data.manualVariablePayValue
                        : 0;

                // Administrative Manual Entry Payload
                // Spread mPfPayload at the end so only relevant PF fields are included.
                // For percentage mode: only employer_pf_percentage is set; pf_annual is omitted.
                // For fixed mode: pf_annual is set; employer_pf_percentage is null.
                // For none mode: both are null.
                const manualPayload = {
                    user_id: userIdInt,
                    basic_annual: data.basicAnnual || 0,
                    hra_annual: data.hraAnnual || 0,
                    special_allowance_annual: data.specialAllowanceAnnual || 0,
                    conveyance_annual: data.conveyanceAnnual || 0,
                    medical_allowance_annual: data.medicalAllowanceAnnual || 0,
                    other_allowance_annual: data.otherAllowanceAnnual || 0,
                    professional_tax_annual: data.professionalTaxAnnual || 0,
                    other_deduction_annual: data.otherDeductionAnnual || 0,
                    variable_pay: calculatedVariablePay,
                    working_days_per_month: data.manualWorkingDays || 22,
                    uan_number: data.uanNumber?.trim() || null,
                    pf_no: data.pfNo?.trim() || null,
                    bank_name: data.bankName?.trim() || null,
                    bank_account: data.bankAccount?.trim() || null,
                    ifsc_code: data.ifscCode?.trim() || null,
                    payment_mode: data.paymentMode || 'Bank Transfer',
                    ...mPfPayload,
                };

                let response;
                if (existingSalary) {
                    // Use standard PUT endpoint for all manual calculations
                    response = await apiService.updateSalaryManualFullEdit(data.userId, manualPayload);
                    toast({
                        title: "Success",
                        description: "Salary details updated successfully.",
                        variant: "success"
                    });
                } else {
                    response = await apiService.createManualSalary(manualPayload);
                    toast({
                        title: "Success",
                        description: "Salary created successfully.",
                        variant: "success"
                    });
                }

                // Update state with backend response
                if (response) {
                    setExistingSalary(response);
                    await loadExistingSalary(data.userId);
                }

            } else {
                // Shared PF Payload Logic for Guided Mode
                const guidedPfPayload: Record<string, any> = {};
                if (data.pfType === 'percentage') {
                    guidedPfPayload.employer_pf_percentage = parseNumber(data.pfValue);
                } else if (data.pfType === 'fixed') {
                    // pf_annual = employee PF annual only
                    guidedPfPayload.pf_annual = parseNumber(data.pfValue) * 12;
                }

                const payload = {
                    user_id: userIdInt,
                    package_ctc_annual: data.annualCtc,
                    variable_pay_type: data.variablePayType,
                    variable_pay_value: data.variablePayValue,
                    working_days_per_month: data.workingDays,
                    uan_number: data.uanNumber?.trim() || null,
                    pf_no: data.pfNo?.trim() || null,
                    bank_name: data.bankName?.trim() || null,
                    bank_account: data.bankAccount?.trim() || null,
                    ifsc_code: data.ifscCode?.trim() || null,
                    payment_mode: data.paymentMode || 'Bank Transfer',
                    ...guidedPfPayload,
                };

                let response;
                if (existingSalary) {
                    const ctcChanged = parseNumber(data.annualCtc) !== parseNumber(existingSalary.annualCtc) ||
                        data.variablePayType !== existingSalary.variablePayType ||
                        parseNumber(data.variablePayValue) !== parseNumber(existingSalary.variablePayValue) ||
                        data.pfType !== (existingSalary.pfEmployer > 0 ? (data.pfType === 'percentage' ? 'percentage' : 'fixed') : 'none');

                    if (ctcChanged) {
                    // Recalculate components via update-ctc
                        await apiService.updateSalaryCtc(data.userId, {
                            annualCtc: payload.package_ctc_annual ?? 0,
                            variablePayType: payload.variable_pay_type,
                            variablePayValue: payload.variable_pay_value,
                            ...pfPayload
                        });
                    }

                    // Update non-calculated fields (Bank details, PF numbers, etc.)
                    response = await apiService.updateSalaryDetails(data.userId, {
                        uan_number: data.uanNumber?.trim() || null,
                        pf_no: data.pfNo?.trim() || null,
                        bank_name: data.bankName?.trim() || null,
                        bank_account: data.bankAccount?.trim() || null,
                        ifsc_code: data.ifscCode?.trim() || null,
                        working_days_per_month: data.workingDays,
                        payment_mode: data.paymentMode,
                        variable_pay_type: data.variablePayType,
                        variable_pay_value: data.variablePayValue,
                        ...pfPayload
                    });

                    toast({
                        title: "Updated",
                        description: "Salary record and details updated successfully.",
                        variant: "success"
                    });
                } else {
                    response = await apiService.createSalary(payload);
                    toast({
                        title: "Created",
                        description: "Salary structure created successfully.",
                        variant: "success"
                    });
                }

                if (response) {
                    setExistingSalary(response);
                    await loadExistingSalary(data.userId);
                }
            }

        } catch (error: any) {
            let errorMessage = "Failed to save salary details. Please check all fields.";
            if (error && typeof error === 'object' && error.message) {
                errorMessage = error.message;

                // Try to parse field-specific errors if it's a 422 or similar
                if (errorMessage.toLowerCase().includes("user_id") || errorMessage.toLowerCase().includes("employee")) {
                    form.setError('userId', { message: errorMessage });
                } else if (errorMessage.toLowerCase().includes("ctc")) {
                    form.setError('annualCtc', { message: errorMessage });
                } else if (errorMessage.toLowerCase().includes("uan")) {
                    form.setError('uanNumber', { message: errorMessage });
                } else if (errorMessage.toLowerCase().includes("pf")) {
                    form.setError('pfNo', { message: errorMessage });
                }
            } else if (typeof error === 'string') {
                errorMessage = error;
            }

            toast({
                title: "Failed to Save",
                description: errorMessage,
                variant: "destructive"
            });
        } finally {
            setIsLoading(false);
        }
    };

    // Validation errors are rendered inline under each field (no duplicate toast)
    const onInvalid = () => {
        // Inline field errors from formState.errors are displayed directly under each field.
    };

    const formatCurrency = (val?: number) => val ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val) : '₹0';

    // Lock Handling



    if (isLoading && !existingSalary && userIdParam) {
        return <div className="flex justify-center p-12"><Loader2 className="animate-spin h-8 w-8" /></div>;
    }

    return (
        <div className="w-full space-y-6">
            {/* Simple Header */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 p-6 bg-blue-50/50 dark:bg-blue-950/20 rounded-lg border-2 border-[#000000]">
                <div className="flex items-center gap-4">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            if (userIdParam) {
                                navigate(`/salary/employee/${userIdParam}`);
                            } else {
                                navigate(-1);
                            }
                        }}
                        className="hover:scale-105 active:scale-95 transition-all border-2 border-[#000000] shadow-lg shadow-blue-500/20" style={{ backgroundColor: "#2563EB", fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", color: "#FFFFFF" }}
                    >
                        <ArrowLeft className="h-4 w-4 mr-2" /> Back
                    </Button>
                    <div>
                        <div className="flex items-center gap-3">
                            <h1 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "30px", fontWeight: "bold" }}>
                                {existingSalary ? 'Salary Structure' : 'Create Salary Structure'}
                            </h1>
                            {existingSalary && (
                                <Badge className="bg-primary text-primary-foreground">
                                    Edit Mode
                                </Badge>
                            )}
                        </div>
                        <p className="mt-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Define compensation, benefits, and statutory details.</p>
                    </div>
                </div>
            </div>

            {/* Step 1: Employee Selection */}
            {
                !watchUserId && (
                    <Card className="max-w-2xl mx-auto mt-10 border-2 border-[#000000] shadow-lg bg-slate-50/50 dark:bg-slate-900/50">
                        <CardHeader className="bg-white/50 dark:bg-slate-800/50">
                            <CardTitle>Select Employee</CardTitle>
                            <CardDescription>Choose an employee to configure their salary structure.</CardDescription>
                        </CardHeader>
                        <CardContent>
                            <div className="space-y-4">
                                <Label className="inline-flex items-center gap-1 font-bold text-black dark:text-white text-sm">
                                    Employee Search <span className="text-red-500">*</span>
                                </Label>
                                <Controller
                                    name="userId"
                                    control={form.control}
                                    render={({ field }) => (
                                        <Select
                                            onValueChange={field.onChange}
                                            value={field.value}
                                            disabled={!!userIdParam}
                                        >
                                            <SelectTrigger className="w-full h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]">
                                                <SelectValue placeholder="Select an employee..." />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {employees
                                                    .filter(emp => emp.role?.toLowerCase() !== 'admin')
                                                    .map(emp => (
                                                        <SelectItem key={emp.id} value={String(emp.id)}>
                                                            <div className="flex flex-col text-left">
                                                                <span className="font-medium">{emp.name}</span>
                                                                <span className="text-xs text-muted-foreground">{emp.employee_id} • {emp.department || 'No Dept'}</span>
                                                            </div>
                                                        </SelectItem>
                                                    ))}
                                            </SelectContent>
                                        </Select>
                                    )}
                                />
                                {form.formState.errors.userId && (
                                    <p className="text-red-500 text-xs mt-1">{form.formState.errors.userId.message}</p>
                                )}
                            </div>
                        </CardContent>
                    </Card>
                )
            }

            {/* Step 2: Full Form (Visible only after selection) */}
            {
                watchUserId && (
                    <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="animate-in slide-in-from-bottom-4 duration-500">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                            {/* Left Column: Input Fields */}
                            <div className="lg:col-span-8 space-y-8">

                                <Tabs value={activeTab} onValueChange={(val) => {
                                    if (val === "auto" || val === "manual") {
                                        activeTabRef.current = val;
                                        setActiveTab(val);
                                        form.clearErrors();
                                    }
                                }} className="w-full">
                                    {(userRole === 'admin' || userRole === 'hr') && (
                                        <TabsList className="grid w-full grid-cols-2 mb-6 bg-slate-100/50 dark:bg-slate-800/50">
                                            <TabsTrigger
                                                value="auto"
                                                className="data-[state=active]:bg-blue-600 data-[state=active]:text-white"
                                                onClick={() => { activeTabRef.current = "auto"; setActiveTab("auto"); form.clearErrors(); setPreviewData(null); }}
                                            >
                                                <Calculator className="h-4 w-4 mr-2" /> Guided Mode
                                            </TabsTrigger>
                                            <TabsTrigger
                                                value="manual"
                                                className="data-[state=active]:bg-blue-600 data-[state=active]:text-white"
                                                onClick={() => { activeTabRef.current = "manual"; setActiveTab("manual"); form.clearErrors(); setPreviewData(null); }}
                                            >
                                                <FileText className="h-4 w-4 mr-2" /> Manual Entry
                                            </TabsTrigger>
                                        </TabsList>
                                    )}

                                    <TabsContent value="auto">
                                        {/* Section 1: Core Compensation - AUTO */}
                                        <Card className="border-2 border-[#000000] shadow-lg bg-blue-50/30 dark:bg-blue-950/10">
                                            <CardHeader className="bg-white/60 dark:bg-slate-800/60">
                                                <CardTitle className="flex items-center gap-2" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                                    <Calculator className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                                    Guided Salary Setup
                                                </CardTitle>
                                                <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Automated compensation structuring based on annual CTC and statutory norms.</CardDescription>
                                            </CardHeader>
                                            <CardContent className="space-y-6">
                                                <div className="grid grid-cols-2 gap-6">
                                                    <div className="space-y-2">
                                                        <Label className="inline-flex items-center gap-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                            Annual CTC (₹) <span className="text-red-500">*</span>
                                                        </Label>
                                                        <div className="relative">
                                                            <span className="absolute left-3 top-2.5 text-muted-foreground font-medium">₹</span>
                                                            <Input
                                                                type="text"
                                                                className="pl-8 h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                                                                placeholder="e.g. 12 00 000"
                                                                disabled={false}
                                                                {...form.register("annualCtc")}
                                                                onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                                onFocus={handleNumericFocus}
                                                                onBlur={(e) => handleNumericBlur(e, 'annualCtc')}
                                                            />
                                                        </div>
                                                        {form.formState.errors.annualCtc && <p className="text-red-500 text-xs mt-1">{form.formState.errors.annualCtc.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="inline-flex items-center gap-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                            Working Days (Month) <span className="text-red-500">*</span>
                                                        </Label>
                                                        <Input
                                                            type="text"
                                                            className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                                                            placeholder="e.g. 22"
                                                            disabled={false}
                                                            {...form.register("workingDays")}
                                                            onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                            onFocus={handleNumericFocus}
                                                            onBlur={(e) => handleNumericBlur(e, 'workingDays')}
                                                        />
                                                        {form.formState.errors.workingDays && <p className="text-red-500 text-xs mt-1">{form.formState.errors.workingDays.message}</p>}
                                                    </div>
                                                </div>

                                                {/* PF Setup Row */}
                                                <div className="grid grid-cols-2 gap-6">
                                                    <div className="space-y-2">
                                                        <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>PF (Provident Fund)</Label>
                                                        <Controller
                                                            name="pfType"
                                                            control={form.control}
                                                            render={({ field }) => (
                                                                <Select onValueChange={field.onChange} value={field.value}>
                                                                    <SelectTrigger className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                        <SelectValue placeholder="Select PF Type" />
                                                                    </SelectTrigger>
                                                                    <SelectContent>
                                                                        <SelectItem value="none">None</SelectItem>
                                                                        <SelectItem value="fixed">Fixed (₹)</SelectItem>
                                                                        <SelectItem value="percentage">Percentage (%)</SelectItem>
                                                                    </SelectContent>
                                                                </Select>
                                                            )}
                                                        />
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                            {watchPfType === 'percentage' ? 'PF Percentage (%)' : watchPfType === 'fixed' ? 'PF Amount (₹)' : 'PF Value'}
                                                        </Label>
                                                        <div className="relative">
                                                            {watchPfType === 'fixed' && (
                                                                <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                                                            )}
                                                            <Input
                                                                type="text"
                                                                className={`h-10 bg-white dark:bg-slate-800 border-2 border-[#000000] ${watchPfType === 'fixed' ? 'pl-8' : ''}`} style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                                                                placeholder={watchPfType === 'percentage' ? 'e.g. 12' : watchPfType === 'fixed' ? 'e.g. 1800' : '0'}
                                                                disabled={watchPfType === 'none'}
                                                                {...form.register("pfValue")}
                                                                onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                                onFocus={handleNumericFocus}
                                                                onBlur={(e) => handleNumericBlur(e, 'pfValue')}
                                                            />
                                                            {watchPfType === 'percentage' && (
                                                                <span className="absolute right-3 top-2.5 text-muted-foreground">%</span>
                                                            )}
                                                        </div>
                                                        {form.formState.errors.pfValue && <p className="text-red-500 text-xs mt-1">{form.formState.errors.pfValue.message}</p>}
                                                        {watchPfType !== 'none' && watchPfValue > 0 && parseNumber(watchCtc) > 0 && (
                                                            <p className="text-xs text-muted-foreground mt-1">
                                                                {watchPfType === 'percentage'
                                                                    ? `≈ ${formatCurrency((parseNumber(watchCtc) * parseNumber(watchPfValue)) / 100)} / year`
                                                                    : `≈ ${formatCurrency(parseNumber(watchPfValue) * 12)} / year`
                                                                }
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                <div className="p-5 bg-white dark:bg-amber-950/20 rounded-lg space-y-5 border-2 border-[#000000]">
                                                    <div className="flex items-center gap-2 uppercase tracking-wider" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                        <TrendingUp className="h-3 w-3" />
                                                        Variable Pay Setup
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                                        <div className="space-y-2">
                                                            <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Type</Label>
                                                            <Controller
                                                                name="variablePayType"
                                                                control={form.control}
                                                                render={({ field }) => (
                                                                    <Select onValueChange={field.onChange} value={field.value} disabled={false}>
                                                                        <SelectTrigger className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                            <SelectValue placeholder="Select Type" />
                                                                        </SelectTrigger>
                                                                        <SelectContent>
                                                                            <SelectItem value="none">No Variable</SelectItem>
                                                                            <SelectItem value="percentage">Percentage (%) of CTC</SelectItem>
                                                                            <SelectItem value="fixed">Fixed Yearly Bonus (INR)</SelectItem>
                                                                        </SelectContent>
                                                                    </Select>
                                                                )}
                                                            />
                                                        </div>
                                                        <div className="space-y-2">
                                                            <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                {watchVarType === 'percentage' ? 'Percentage (%)' : watchVarType === 'fixed' ? 'Amount (₹)' : 'Value'}
                                                            </Label>
                                                            <div className="relative">
                                                                {watchVarType === 'fixed' && (
                                                                    <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                                                                )}
                                                                <Input
                                                                    type="text"
                                                                    className={`h-10 bg-white dark:bg-slate-800 border-2 border-[#000000] ${watchVarType === 'fixed' ? 'pl-8' : ''}`} style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                                                                    placeholder={watchVarType === 'percentage' ? "e.g. 10" : "e.g. 50 000"}
                                                                    disabled={watchVarType === 'none'}
                                                                    {...form.register("variablePayValue")}
                                                                    onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                                    onFocus={handleNumericFocus}
                                                                    onBlur={(e) => handleNumericBlur(e, 'variablePayValue')}
                                                                />
                                                                {watchVarType === 'percentage' && (
                                                                    <span className="absolute right-3 top-2.5 text-muted-foreground">%</span>
                                                                )}
                                                            </div>
                                                            {form.formState.errors.variablePayValue && <p className="text-red-500 text-xs mt-1">{form.formState.errors.variablePayValue.message}</p>}
                                                            {watchVarType !== 'none' && watchVarValue > 0 && parseNumber(watchCtc) > 0 && (
                                                                <div className="flex items-center gap-2 mt-2">
                                                                    <div className="h-px flex-1 bg-border" />
                                                                    <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                                                        {watchVarType === 'percentage'
                                                                            ? `≈ ${formatCurrency((parseNumber(watchCtc) * parseNumber(watchVarValue)) / 100)} / year`
                                                                            : `≈ ${((parseNumber(watchVarValue) / parseNumber(watchCtc)) * 100).toFixed(2)}% of CTC`
                                                                        }
                                                                    </p>
                                                                    <div className="h-px flex-1 bg-border" />
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>

                                            </CardContent>
                                        </Card>

                                        {/* HR Configuration Guide */}
                                        {userRole === 'hr' && (
                                            <div className="mt-8 p-6 bg-gradient-to-br from-blue-50/50 to-indigo-50/50 dark:from-blue-900/10 dark:to-indigo-900/10 rounded-2xl border-2 border-[#000000] shadow-sm relative overflow-hidden group">
                                                <div className="absolute top-0 right-0 -mr-4 -mt-4 h-24 w-24 bg-blue-500/5 rounded-full blur-2xl transition-all duration-700 group-hover:bg-blue-500/15" />
                                                <div className="relative space-y-4">
                                                    <div className="flex items-center gap-3">
                                                        <div className="h-10 w-10 rounded-xl bg-white dark:bg-gray-800 flex items-center justify-center shadow-sm border border-blue-100 dark:border-blue-700">
                                                            <TrendingUp className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                                        </div>
                                                        <h3 className="text-sm font-black text-gray-900 dark:text-gray-100 uppercase tracking-widest">HR Configuration Guide</h3>
                                                    </div>
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                        <div className="p-4 bg-white/60 dark:bg-gray-800/60 rounded-xl border border-blue-50 dark:border-blue-700/50 backdrop-blur-sm">
                                                            <p className="text-[10px] font-bold text-blue-700 dark:text-blue-400 uppercase mb-1.5 flex items-center gap-2">
                                                                <Calculator className="h-3 w-3" /> Standard Rules
                                                            </p>
                                                            <p className="text-xs text-muted-foreground leading-relaxed font-semibold">
                                                                System auto-splits CTC into Basic (50%), HRA (50% of Basic), and Balancing Allowances to ensure tax efficiency.
                                                            </p>
                                                        </div>
                                                        <div className="p-4 bg-white/60 dark:bg-gray-800/60 rounded-xl border border-blue-50 dark:border-blue-700/50 backdrop-blur-sm">
                                                            <p className="text-[10px] font-bold text-blue-700 dark:text-blue-400 uppercase mb-1.5 flex items-center gap-2">
                                                                <AlertCircle className="h-3 w-3" /> Statutory Compliance
                                                            </p>
                                                            <p className="text-xs text-muted-foreground leading-relaxed font-semibold">
                                                                EPF and Professional Tax are calculated per Government of India slabs. All calculations are real-time and policy-compliant.
                                                            </p>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </TabsContent>

                                    <TabsContent value="manual">
                                        {/* Section 1: Core Compensation - MANUAL */}
                                        <Card className="border-2 border-[#000000] shadow-lg bg-white-50/30 dark:bg-white-950/10">
                                            <CardHeader className="bg-white/60 dark:bg-slate-800/60">
                                                <CardTitle className="flex items-center gap-2" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                                    <FileText className="h-5 w-5 text-orange-600 dark:text-orange-400" />
                                                    Manual Compensation Entry
                                                    <Badge variant="destructive" className="ml-2">Admin Only</Badge>
                                                </CardTitle>
                                                <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Provide exact annual values for each salary component.</CardDescription>
                                            </CardHeader>
                                            <CardContent className="space-y-6">
                                                <div className="p-4 bg-amber-50/50 dark:bg-amber-950/20 rounded-lg border-2 border-[#000000]">
                                                    <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>
                                                        <strong style={{ color: "#1E40AF" }}>Note:</strong> Enter exact annual values for each salary component. The system will automatically calculate total CTC and monthly breakdowns.
                                                    </p>
                                                </div>

                                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                                                    <div className="space-y-2">
                                                        <Label className="uppercase inline-flex items-center gap-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                            Basic Annual (₹) <span className="text-red-500">*</span>
                                                        </Label>
                                                        <Input
                                                            type="text"
                                                            className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("basicAnnual")}
                                                            onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                            onFocus={handleNumericFocus}
                                                            onBlur={(e) => handleNumericBlur(e, 'basicAnnual')}
                                                        />
                                                        {form.formState.errors.basicAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.basicAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>HRA Annual (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("hraAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'hraAnnual')} />
                                                        {form.formState.errors.hraAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.hraAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Special Allowance (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("specialAllowanceAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'specialAllowanceAnnual')} />
                                                        {form.formState.errors.specialAllowanceAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.specialAllowanceAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Conveyance (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("conveyanceAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'conveyanceAnnual')} />
                                                        {form.formState.errors.conveyanceAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.conveyanceAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Medical (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("medicalAllowanceAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'medicalAllowanceAnnual')} />
                                                        {form.formState.errors.medicalAllowanceAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.medicalAllowanceAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Other Allowance (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("otherAllowanceAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'otherAllowanceAnnual')} />
                                                        {form.formState.errors.otherAllowanceAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.otherAllowanceAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Professional Tax (₹)</Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("professionalTaxAnnual")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'professionalTaxAnnual')} />
                                                        {form.formState.errors.professionalTaxAnnual && <p className="text-red-500 text-xs mt-1">{form.formState.errors.professionalTaxAnnual.message}</p>}
                                                    </div>
                                                    <div className="space-y-2">
                                                        <Label className="uppercase inline-flex items-center gap-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                            Working Days <span className="text-red-500">*</span>
                                                        </Label>
                                                        <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} {...form.register("manualWorkingDays")} onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')} onFocus={handleNumericFocus} onBlur={(e) => handleNumericBlur(e, 'manualWorkingDays')} />
                                                        {form.formState.errors.manualWorkingDays && <p className="text-red-500 text-xs mt-1">{form.formState.errors.manualWorkingDays.message}</p>}
                                                    </div>


                                                    <div className="space-y-2 lg:col-span-2 p-4 bg-white-50/50 dark:bg-white-950/20 rounded-lg border-2 border-[#000000]">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Provident Fund (PF)</Label>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Type</Label>
                                                                <Controller
                                                                    name="manualPfType"
                                                                    control={form.control}
                                                                    render={({ field }) => (
                                                                        <Select onValueChange={field.onChange} value={field.value}>
                                                                            <SelectTrigger className="h-10 bg-white dark:bg-slate-800" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                                <SelectValue placeholder="Select PF Type" />
                                                                            </SelectTrigger>
                                                                            <SelectContent>
                                                                                <SelectItem value="none">None</SelectItem>
                                                                                <SelectItem value="fixed">Fixed (₹)</SelectItem>
                                                                                <SelectItem value="percentage">Percentage (%)</SelectItem>
                                                                            </SelectContent>
                                                                        </Select>
                                                                    )}
                                                                />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{watchManualPfType === 'percentage' ? 'PF Percentage (%)' : watchManualPfType === 'fixed' ? 'PF Amount (₹/month)' : 'PF Value'}</Label>
                                                                <div className="relative">
                                                                    {watchManualPfType === 'fixed' && (
                                                                        <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                                                                    )}
                                                                    <Controller
                                                                        name="manualPfValue"
                                                                        control={form.control}
                                                                        render={({ field }) => (
                                                                            <NumericInput
                                                                                value={field.value ?? 0}
                                                                                onChange={field.onChange}
                                                                                onBlur={field.onBlur}
                                                                                placeholder={watchManualPfType === 'percentage' ? 'e.g. 12' : watchManualPfType === 'fixed' ? 'e.g. 1800' : '0'}
                                                                                disabled={watchManualPfType === 'none'}
                                                                                className={`h-10 bg-white dark:bg-slate-800 ${watchManualPfType === 'fixed' ? 'pl-8' : ''}`}
                                                                                style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}
                                                                            />
                                                                        )}
                                                                    />
                                                                    {watchManualPfType === 'percentage' && (
                                                                        <span className="absolute right-3 top-2.5 text-muted-foreground">%</span>
                                                                    )}
                                                                </div>
                                                                {form.formState.errors.manualPfValue && <p className="text-red-500 text-xs mt-1">{form.formState.errors.manualPfValue.message}</p>}
                                                                {watchManualPfType !== 'none' && watchManualPfValue > 0 && (
                                                                    <p className="text-xs text-muted-foreground mt-1">
                                                                        {watchManualPfType === 'percentage'
                                                                            ? `≈ ${formatCurrency((totalCalculatedManualCTC * parseNumber(watchManualPfValue)) / 100)} / year`
                                                                            : `≈ ${formatCurrency(parseNumber(watchManualPfValue) * 12)} / year`
                                                                        }
                                                                    </p>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div className="space-y-2 lg:col-span-2 p-4 bg-white-50/50 dark:bg-white-950/20 rounded-lg border-2 border-[#000000]">
                                                        <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Variable Pay / Performance Bonus</Label>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                                            <div className="space-y-2">
                                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Type</Label>
                                                                <Controller
                                                                    name="manualVariablePayType"
                                                                    control={form.control}
                                                                    render={({ field }) => (
                                                                        <Select
                                                                            onValueChange={field.onChange}
                                                                            value={field.value}
                                                                            disabled={false}
                                                                        >
                                                                            <SelectTrigger className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                                <SelectValue placeholder="Select type" />
                                                                            </SelectTrigger>
                                                                            <SelectContent>
                                                                                <SelectItem value="none">None</SelectItem>
                                                                                <SelectItem value="percentage">Percentage of CTC</SelectItem>
                                                                                <SelectItem value="fixed">Fixed Amount</SelectItem>
                                                                            </SelectContent>
                                                                        </Select>
                                                                    )}
                                                                />
                                                            </div>
                                                            <div className="space-y-2">
                                                                <Label className="text-xs uppercase text-muted-foreground">
                                                                    {form.watch('manualVariablePayType') === 'percentage' ? 'Percentage (%)' : 'Amount (₹)'}
                                                                </Label>
                                                                <div className="relative">
                                                                    {form.watch('manualVariablePayType') === 'fixed' && (
                                                                        <span className="absolute left-3 top-2.5 text-muted-foreground">₹</span>
                                                                    )}
                                                                    <Input
                                                                        type="text"
                                                                        className={`h-10 bg-white dark:bg-slate-800 ${form.watch('manualVariablePayType') === 'fixed' ? 'pl-8' : ''}`}
                                                                        placeholder={form.watch('manualVariablePayType') === 'percentage' ? "e.g. 10" : "e.g. 50 000"}
                                                                        disabled={form.watch('manualVariablePayType') === 'none'}
                                                                        {...form.register("manualVariablePayValue")}
                                                                        onInput={(e) => e.currentTarget.value = e.currentTarget.value.replace(/[^0-9\s.]/g, '')}
                                                                        onFocus={handleNumericFocus}
                                                                        onBlur={(e) => handleNumericBlur(e, 'manualVariablePayValue')}
                                                                    />
                                                                    {form.watch('manualVariablePayType') === 'percentage' && (
                                                                        <span className="absolute right-3 top-2.5 text-muted-foreground">%</span>
                                                                    )}
                                                                </div>
                                                                {form.formState.errors.manualVariablePayValue && <p className="text-red-500 text-xs mt-1">{form.formState.errors.manualVariablePayValue.message}</p>}
                                                            </div>
                                                        </div>
                                                        {form.watch('manualVariablePayType') !== 'none' && form.watch('manualVariablePayValue') > 0 && (
                                                            <div className="flex items-center gap-2 mt-2">
                                                                <div className="h-px flex-1 bg-border" />
                                                                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                                                    {form.watch('manualVariablePayType') === 'percentage'
                                                                        ? `≈ ${formatCurrency((totalCalculatedManualCTC * parseNumber(form.watch('manualVariablePayValue'))) / 100)} / year`
                                                                        : `≈ ${((parseNumber(form.watch('manualVariablePayValue')) / totalCalculatedManualCTC) * 100).toFixed(2)}% of CTC`
                                                                    }
                                                                </p>
                                                                <div className="h-px flex-1 bg-border" />
                                                            </div>
                                                        )}
                                                    </div>

                                                </div>
                                            </CardContent>
                                        </Card>
                                    </TabsContent>
                                </Tabs>

                                {/* Bank & Statutory Details Card (Shared) */}
                                <Card className="border-2 border-[#000000] shadow-lg bg-slate-50/30 dark:bg-slate-900/10 mb-6">
                                    <CardHeader className="bg-white/60 dark:bg-slate-800/60">
                                        <CardTitle className="flex items-center gap-2" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                            <span className="h-5 w-5 text-slate-600 dark:text-slate-400 flex items-center justify-center text-xl"> ₹ </span>
                                            Bank &amp; Statutory Details
                                        </CardTitle>
                                        <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Optional — employee bank account, PF registration, and payment mode.</CardDescription>
                                    </CardHeader>
                                    <CardContent className="space-y-5">
                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>UAN Number (Optional)</Label>
                                                <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} placeholder="e.g. 975610472162" {...form.register("uanNumber")} />
                                                {form.formState.errors.uanNumber && <p className="text-red-500 text-xs mt-1">{form.formState.errors.uanNumber.message}</p>}
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>PF Number (Optional)</Label>
                                                <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} placeholder="e.g. MH/PUN/9673924/168/1039756" {...form.register("pfNo")} />
                                                {form.formState.errors.pfNo && <p className="text-red-500 text-xs mt-1">{form.formState.errors.pfNo.message}</p>}
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Bank Name (Optional)</Label>
                                                <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} placeholder="e.g. SBI" {...form.register("bankName")} />
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Bank Account Number (Optional)</Label>
                                                <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} placeholder="e.g. 910383452746" {...form.register("bankAccount")} />
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>IFSC Code (Optional)</Label>
                                                <Input type="text" className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }} placeholder="e.g. SBIN0002638" {...form.register("ifscCode")} />
                                            </div>
                                            <div className="space-y-2">
                                                <Label className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Payment Mode</Label>
                                                <Controller
                                                    name="paymentMode"
                                                    control={form.control}
                                                    render={({ field }) => (
                                                        <Select onValueChange={field.onChange} value={field.value}>
                                                            <SelectTrigger className="h-10 bg-white dark:bg-slate-800 border-2 border-[#000000]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>
                                                                <SelectValue placeholder="Select payment mode" />
                                                            </SelectTrigger>
                                                            <SelectContent>
                                                                <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                                                                <SelectItem value="Cash">Cash</SelectItem>
                                                                <SelectItem value="Cheque">Cheque</SelectItem>
                                                            </SelectContent>
                                                        </Select>
                                                    )}
                                                />
                                            </div>
                                        </div>
                                    </CardContent>
                                </Card>


                                {/* Section 3: Live Calculation Breakdown */}
                                <Card className="border-2 border-[#000000] shadow-lg bg-white/60 dark:bg-slate-800/60">
                                    <CardHeader className="bg-white/60 dark:bg-slate-800/60">
                                        <CardTitle className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <Calculator className="h-5 w-5 text-green-600 dark:text-green-400" />
                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>Estimated Payroll Breakdown</span>
                                            </div>
                                            {isCalculating && <Loader2 className="h-4 w-4 animate-spin" />}
                                        </CardTitle>
                                        <CardDescription style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Detailed earnings and statutory deductions based on CTC.</CardDescription>
                                    </CardHeader>
                                    <CardContent>
                                        {!previewData ? (
                                            <div className="py-12 flex flex-col items-center justify-center text-muted-foreground bg-muted/50 rounded-lg border border-dashed">
                                                <Calculator className="h-10 w-10 mb-2 opacity-20" />
                                                <p>{activeTab === 'manual' ? 'Enter manual components to see breakdown' : 'Enter Annual CTC to see breakdown'}</p>
                                            </div>
                                        ) : (
                                            <div className="space-y-6">
                                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                                    <div className="space-y-4 p-4 bg-blue-50/50 dark:bg-blue-950/20 rounded-lg border-2 border-[#000000]">
                                                        <h4 className="uppercase tracking-wider" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>MONTHLY EARNING</h4>
                                                        <div className="space-y-3">
                                                            <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Basic Salary</span>
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{formatCurrency(previewData.monthlyBasic)}</span>
                                                            </div>
                                                            <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>HRA</span>
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{formatCurrency(previewData.hra)}</span>
                                                            </div>
                                                            <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Special Allowance</span>
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{formatCurrency(previewData.specialAllowance)}</span>
                                                            </div>
                                                            {previewData.medicalAllowance > 0 && (
                                                                <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Medical Allowance</span>
                                                                    <span className="font-semibold">{formatCurrency(previewData.medicalAllowance)}</span>
                                                                </div>
                                                            )}
                                                            {previewData.conveyanceAllowance > 0 && (
                                                                <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Conveyance Allowance</span>
                                                                    <span className="font-semibold">{formatCurrency(previewData.conveyanceAllowance)}</span>
                                                                </div>
                                                            )}
                                                            {previewData.otherAllowance > 0 && (
                                                                <div className="flex justify-between items-center py-2 border-b border-blue-100/50 dark:border-blue-900/30">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Other Allowance</span>
                                                                    <span className="font-semibold">{formatCurrency(previewData.otherAllowance)}</span>
                                                                </div>
                                                            )}
                                                            <div className="flex justify-between items-center py-2 mt-4 bg-blue-100/50 dark:bg-blue-900/30 px-2 rounded font-semibold">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Monthly Gross</span>
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>{formatCurrency(previewData.monthlyGross)}</span>
                                                            </div>
                                                        </div>
                                                    </div>

                                                    <div className="space-y-4 p-4 bg-rose-50/50 dark:bg-rose-950/20 rounded-lg border-2 border-[#000000]">
                                                        <h4 className="uppercase tracking-wider" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>STATUTARY DEDUCTION</h4>
                                                        <div className="space-y-3">
                                                            <div className="flex justify-between items-center py-2 border-b border-rose-100/50 dark:border-rose-900/30">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>EPF (Employer)</span>
                                                                <span className="text-[10px] text-blue-600 font-bold uppercase tracking-tighter text-right">Contribution</span>
                                                            </div>
                                                            <div className="flex justify-between items-center py-2 border-b border-rose-100/50 dark:border-rose-900/30">
                                                                <div className="flex flex-col">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>EPF (Employee)</span>
                                                                    {previewData.pfNo && (
                                                                        <span className="text-[10px] text-muted-foreground uppercase tracking-widest">PF NO: {previewData.pfNo}</span>
                                                                    )}
                                                                </div>
                                                                <div className="flex flex-col items-end">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>-{formatCurrency(previewData.pfEmployee)}</span>
                                                                    <span className="text-[10px] text-rose-600 font-bold uppercase tracking-tighter">Statutory Deduction</span>
                                                                </div>
                                                            </div>
                                                            <div className="flex justify-between items-center py-2 border-b border-rose-100/50 dark:border-rose-900/30">
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Professional Tax</span>
                                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>-{formatCurrency(previewData.professionalTax)}</span>
                                                            </div>

                                                            <div className="flex flex-col py-2 mt-4 bg-rose-100/50 dark:bg-rose-900/30 px-2 rounded">
                                                                <div className="flex justify-between items-center font-semibold">
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Total Deductions</span>
                                                                    <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>-{formatCurrency(previewData.monthlyDeductions)}</span>
                                                                </div>
                                                                <div className="text-[10px] text-rose-600 mt-1 font-bold text-right italic">
                                                                    ({Math.round(previewData.pfEmployee)} EPF + {Math.round(previewData.professionalTax)} PT = {Math.round(previewData.monthlyDeductions)})
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="p-4 bg-amber-50/50 dark:bg-amber-950/20 rounded-lg border-2 border-[#000000] flex items-start gap-3">
                                                    <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                                    <p className="leading-relaxed" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#A16207", fontSize: "14px" }}>
                                                        <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000" }}>Values are estimates based on standard Indian payroll regulations.</span> EPF (Employee share) and Professional Tax are deducted from the Monthly Gross to calculate the final In-Hand pay.
                                                    </p>
                                                </div>
                                            </div>
                                        )}
                                    </CardContent>
                                </Card>
                            </div>

                            {/* Right Column: Sticky Summary & Sidebar */}
                            <div className="lg:col-span-4 lg:sticky lg:top-0 space-y-6">
                                <Card className="border-2 border-[#000000] shadow-lg bg-indigo-50/30 dark:bg-indigo-950/10">
                                    <CardHeader className="bg-white/60 dark:bg-slate-800/60">
                                        <div className="flex items-center justify-between mb-4">
                                            <Badge variant="outline" className="rounded-full" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#2563EB", fontSize: "12px", border: "1px solid #BFDBFE", backgroundColor: "#EFF6FF" }}>Live Preview</Badge>
                                            <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>
                                                {new Date().toLocaleDateString('default', { month: 'short', day: 'numeric' })}
                                            </span>
                                        </div>
                                        <div className="mb-4">
                                            <p className="text-sm text-muted-foreground uppercase tracking-wider mb-2 flex items-center gap-2">
                                                <span className="w-4 h-4 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-lg"> ₹ </span>
                                                     
                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Estimated In-Hand Pay</span>
                                            </p>
                                            <div className="flex items-baseline gap-2">
                                                <h2 className="tracking-tight" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "24px", fontWeight: "bold" }}>
                                                    {previewData ? formatCurrency(previewData.monthlyInHand) : '₹0'}
                                                </h2>
                                                <span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>per month</span>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-4">
                                            <div className="p-3 bg-white/50 dark:bg-slate-800/50 rounded-lg border-2 border-[#000000]">
                                                <div className="flex items-center gap-2 mb-2">
                                                    <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                                                    <p className="uppercase tracking-wider" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Annual CTC</p>
                                                </div>
                                                <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                                    {previewData ? formatCurrency(previewData.annualCtc) : (activeTab === 'manual' ? formatCurrency(totalCalculatedManualCTC) : formatCurrency(parseNumber(watchCtc)))}
                                                </p>
                                            </div>
                                            <div className="p-3 bg-white/50 dark:bg-slate-800/50 rounded-lg border-2 border-[#000000]">
                                                <div className="flex items-center gap-2 mb-2">
                                                    <Calculator className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                                                    <p className="uppercase tracking-wider" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Monthly Gross</p>
                                                </div>
                                                <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>
                                                    {previewData ? formatCurrency(previewData.monthlyGross) : '₹0'}
                                                </p>
                                            </div>
                                        </div>
                                    </CardHeader>

                                    <CardContent className="space-y-6">
                                        {/* Validation Status */}
                                        <div className="space-y-4">
                                            <div className="flex items-center gap-4 p-4 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-lg border-2 border-[#000000]">
                                                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                                                <div>
                                                    <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Structure Validation Passed</p>
                                                    <p className="mt-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>All salary components are compliant</p>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-4 p-4 bg-blue-50/50 dark:bg-blue-950/20 rounded-lg border-2 border-[#000000]">
                                                <Calendar className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                                                <div>
                                                    <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>Effective Date</p>
                                                    <p className="mt-1" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>Starting {new Date().toLocaleDateString('default', { month: 'long', year: 'numeric' })}</p>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Action Buttons */}
                                        <div className="space-y-4">
                                            <Button
                                                type="submit"
                                                className="w-full"
                                                disabled={isLoading || isCalculating || !previewData}
                                            >
                                                {isLoading ? (
                                                    <>
                                                        <Loader2 className="animate-spin h-4 w-4 mr-2" />
                                                        Processing...
                                                    </>
                                                ) : (
                                                    <>
                                                        <Save className="h-4 w-4 mr-2" />
                                                        {existingSalary ? 'Confirm & Save Changes' : 'Initialize Salary Structure'}
                                                    </>
                                                )}
                                            </Button>

                                        </div>





                                        {/* Footer Note */}
                                        <div className="text-center">
                                            <p className="leading-relaxed" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px" }}>
                                                By saving, you confirm this salary structure complies with internal policies and tax regulations.
                                            </p>
                                        </div>
                                    </CardContent>
                                </Card>
                            </div>
                        </div >
                    </form >
                )
            }
            {
                !previewData && watchUserId && (
                    <div className="text-center py-12 text-muted-foreground animate-pulse">
                        <p>Enter Compensation details above to generate real-time preview</p>
                    </div>
                )
            }
        </div >
    );
};

export default AddEditSalary;
