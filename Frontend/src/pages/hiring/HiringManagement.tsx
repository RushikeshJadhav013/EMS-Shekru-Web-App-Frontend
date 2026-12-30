import React, { useEffect, useState, useRef, useMemo } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Pagination } from "@/components/ui/pagination";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { toast } from "@/hooks/use-toast";
import {
  Plus,
  Edit,
  Trash2,
  Search,
  Filter,
  Eye,
  Share2,
  Linkedin,
  Star,
  FileText,
  Users,
  Briefcase,
  Calendar,
  MapPin,
  IndianRupee,
  Loader2,
  ExternalLink,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import { useAuth } from "@/contexts/AuthContext";
import {
  addMinutesISTDateTimeLocal,
  formatCalendarYMD,
  formatInstantInIST,
  getDiffMinutesIST,
  parseISTDateTimeLocal,
  toISTDateTimeISO,
  toISTDateTimeLocalValue,
} from "@/utils/istCalendar";
import { apiService, API_BASE_URL } from "@/lib/api";
import { cn } from "@/lib/utils";
import SummaryCard from "@/components/ui/SummaryCard";
import { UserCheck, CalendarCheck } from "lucide-react";

interface Vacancy {
  vacancy_id: number;
  title: string;
  department: string;
  description: string;
  requirements: string;
  responsibilities?: string;
  nice_to_have_skills?: string;
  location: string;
  employment_type: string;
  salary_range?: string;
  status: string;
  candidates_count: number;
  created_at: string;
  updated_at: string;
  posted_on_linkedin?: boolean;
  posted_on_naukri?: boolean;
  posted_on_indeed?: boolean;
  posted_on_other?: boolean;
  social_media_links?: string;
}

interface Candidate {
  candidate_id: number;
  vacancy_id: number;
  vacancy_title?: string;
  vacancy_department?: string;
  first_name?: string;
  last_name?: string;
  name: string;
  email: string;
  phone?: string;
  resume_url?: string;
  resume_external_url?: string;
  cover_letter?: string;
  status: string;
  interview_date?: string;
  interview_time?: string;
  interview_mode?: string;
  location_or_link?: string;
  interviewer_name?: string;
  applied_at: string;
  updated_at: string;
}

interface Interview {
  interview_id: number;
  candidate_id: number;
  candidate_name?: string;
  vacancy_id: number;
  vacancy_title?: string;
  vacancy_department?: string;
  start_time: string;
  end_time: string;
  mode: "remote" | "onsite" | "phone";
  location: string;
  round_type: string;
  panel_members: number[];
  status:
  | "scheduled"
  | "completed"
  | "cancelled"
  | "rescheduled"
  | "no_show"
  | "selected"
  | "rejected";
  scheduled_by?: number;
  scheduled_at: string;
  updated_at: string | null;
  notes?: string;
  interviewer_name?: string;
  duration_minutes?: number;
}

interface InterviewFeedback {
  id: number; // API field
  feedback_id?: number; // Keep for compatibility if needed elsewhere
  interview_id: number;
  panel_member_id?: number;
  panel_member_name?: string;
  panel_member_role?: string;
  interviewer_id?: number;
  interviewer_name?: string;
  feedback_summary?: string;
  rating: number;
  technical_rating?: number;
  communication_rating?: number;
  strengths?: string;
  weaknesses?: string;
  recommendation: "hire" | "reject" | "hold";
  comments?: string;
  created_at: string;
  updated_at: string;
}

export default function HiringManagement() {
  const { t } = useLanguage();
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState("vacancies");
  const [vacancies, setVacancies] = useState<Vacancy[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [candidateInterviews, setCandidateInterviews] = useState<Interview[]>(
    [],
  );
  const [vacancyInterviews, setVacancyInterviews] = useState<Interview[]>([]);
  const [feedback, setFeedback] = useState<InterviewFeedback[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState<number | null>(null);
  const [allEmployees, setAllEmployees] = useState<any[]>([]);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDepartment, setSelectedDepartment] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");

  // Pagination states
  const [vacancyPage, setVacancyPage] = useState(1);
  const [vacancyRowsPerPage, setVacancyRowsPerPage] = useState(10);
  const [candidatePage, setCandidatePage] = useState(1);
  const [candidateRowsPerPage, setCandidateRowsPerPage] = useState(10);
  const [interviewPage, setInterviewPage] = useState(1);
  const [interviewRowsPerPage, setInterviewRowsPerPage] = useState(10);

  // Dialogs
  const [isVacancyDialogOpen, setIsVacancyDialogOpen] = useState(false);
  const [isViewVacancyDialogOpen, setIsViewVacancyDialogOpen] = useState(false);
  const [isSocialMediaDialogOpen, setIsSocialMediaDialogOpen] = useState(false);
  const [isViewCandidateDialogOpen, setIsViewCandidateDialogOpen] =
    useState(false);
  const [isInterviewDialogOpen, setIsInterviewDialogOpen] = useState(false);
  const [isFeedbackDialogOpen, setIsFeedbackDialogOpen] = useState(false);
  const [isViewInterviewDialogOpen, setIsViewInterviewDialogOpen] =
    useState(false);
  const [selectedVacancy, setSelectedVacancy] = useState<Vacancy | null>(null);
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(
    null,
  );
  const [selectedInterview, setSelectedInterview] = useState<Interview | null>(
    null,
  );
  const [selectedFeedback, setSelectedFeedback] =
    useState<InterviewFeedback | null>(null);

  // Form data
  const [vacancyFormData, setVacancyFormData] = useState({
    title: "",
    department: user?.role === "hr" ? user.department || "" : "",
    description: "",
    requirements: "",
    responsibilities: "",
    nice_to_have_skills: "",
    location: "",
    employment_type: "full-time",
    salary_range: "",
    status: "open",
    posted_on_linkedin: false,
    posted_on_naukri: false,
    posted_on_indeed: false,
    posted_on_other: false,
  });

  type VacancyFormErrorField =
    | "title"
    | "department"
    | "location"
    | "description"
    | "salary_range"
    | "responsibilities"
    | "requirements"
    | "nice_to_have_skills";

  const [vacancyFormErrors, setVacancyFormErrors] = useState<
    Partial<Record<VacancyFormErrorField, string>>
  >({});

  const [socialMediaData, setSocialMediaData] = useState({
    platforms: [] as string[],
    links: {} as Record<string, string>,
  });

  const [isCandidateDialogOpen, setIsCandidateDialogOpen] = useState(false);
  const [candidateFormData, setCandidateFormData] = useState({
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
    vacancy_id: "",
    resume_external_url: "",
    status: "applied",
  });
  const [candidateResumeFile, setCandidateResumeFile] = useState<File | null>(
    null,
  );

  const [interviewFormData, setInterviewFormData] = useState({
    candidate_id: "",
    vacancy_id: "",
    start_time: "",
    end_time: "",
    mode: "remote" as Interview["mode"],
    location: "",
    round_type: "Technical",
    interviewer_name: "",
    duration_minutes: 60,
    panel_members: [] as number[],
    status: "scheduled" as Interview["status"],
    notes: "",
  });

  const [feedbackFormData, setFeedbackFormData] = useState({
    rating: 3,
    feedback_summary: "",
    technical_rating: 3,
    communication_rating: 3,
    strengths: "",
    weaknesses: "",
    recommendation: "hold" as InterviewFeedback["recommendation"],
    comments: "",
  });

  const [isShortlistDialogOpen, setIsShortlistDialogOpen] = useState(false);
  const [shortlistFormData, setShortlistFormData] = useState({
    interview_date: "",
    interview_time: "",
    interview_mode: "remote",
    location_or_link: "",
    interviewer_name: "",
    round_type: "Technical",
    vacancy_id: "",
    panel_members: [] as number[],
  });

  const [isUpdateResumeDialogOpen, setIsUpdateResumeDialogOpen] =
    useState(false);
  const [resumeUpdateData, setResumeUpdateData] = useState({
    resume_external_url: "",
  });
  const [newResumeFile, setNewResumeFile] = useState<File | null>(null);

  type RichTextField =
    | "description"
    | "responsibilities"
    | "requirements"
    | "nice_to_have_skills";

  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const responsibilitiesRef = useRef<HTMLTextAreaElement | null>(null);
  const requirementsRef = useRef<HTMLTextAreaElement | null>(null);
  const niceToHaveRef = useRef<HTMLTextAreaElement | null>(null);

  const richTextRefs = useMemo(
    () => ({
      description: descriptionRef,
      responsibilities: responsibilitiesRef,
      requirements: requirementsRef,
      nice_to_have_skills: niceToHaveRef,
    }),
    [],
  );

  // Fetch core departments from the Departments API (not scraped from employees)
  // Ensure department dropdown options never contain empty/whitespace strings
  const normalizeDepartmentNames = (items: unknown[]): string[] =>
    Array.from(
      new Set<string>(
        items
          .filter(
            (item): item is string =>
              typeof item === "string" && item.trim().length > 0,
          )
          .map((item) => item.trim()),
      ),
    );

  useEffect(() => {
    const fetchDepartments = async () => {
      try {
        const data = await apiService.getDepartments();
        const deptList = Array.isArray(data)
          ? data
          : Array.isArray((data as any)?.departments)
            ? (data as any).departments
            : Array.isArray((data as any)?.data)
              ? (data as any).data
              : [];
        const activeDeptNames = normalizeDepartmentNames(
          deptList
            .filter(
              (dept: any) =>
                (dept?.status || "").toLowerCase() === "active" ||
                dept?.status === undefined,
            )
            .map((dept: any) => dept?.name),
        ).sort();
        setDepartments(activeDeptNames);
      } catch (error) {
        console.error("Failed to fetch departments:", error);
      }
    };
    fetchDepartments();
  }, []);

  // Fetch vacancies
  const fetchVacancies = async () => {
    setIsLoading(true);
    try {
      const dept =
        selectedDepartment !== "all" ? selectedDepartment : undefined;
      const status = selectedStatus !== "all" ? selectedStatus : undefined;
      const data = await apiService.getVacancies(dept, status);
      setVacancies(Array.isArray(data) ? data : data?.vacancies || []);
    } catch (error: any) {
      console.error("Failed to fetch vacancies:", error);
      toast({
        title: "Error",
        description: error.message || "Failed to load vacancies",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch candidates
  const fetchCandidates = async () => {
    setIsLoading(true);
    try {
      const status = selectedStatus !== "all" ? selectedStatus : undefined;
      const data = await apiService.getCandidates(undefined, status);
      setCandidates(Array.isArray(data) ? data : data?.candidates || []);
    } catch (error: any) {
      console.error("Failed to fetch candidates:", error);
      toast({
        title: "Error",
        description: error.message || "Failed to load candidates",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch interviews
  const fetchInterviews = async () => {
    setIsLoading(true);
    try {
      const status = selectedStatus !== "all" ? selectedStatus : undefined;
      const data = await apiService.getInterviews({ status_filter: status });
      setInterviews(Array.isArray(data) ? data : data?.interviews || []);
    } catch (error: any) {
      console.error("Failed to fetch interviews:", error);
      setInterviews([]);
      toast({
        title: "Error",
        description: error.message || "Failed to load interviews",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Fetch employees for interviewer selection
  const fetchEmployees = async () => {
    try {
      const data = await apiService.getAllEmployees();
      const employees = Array.isArray(data) ? data : [];
      // Ensure each employee has an id field (mapping from user_id if necessary)
      const mappedData = employees.map((emp: any) => ({
        ...emp,
        id: emp.id || emp.user_id,
      }));
      setAllEmployees(mappedData);
    } catch (error) {
      console.error("Failed to fetch employees:", error);
      setAllEmployees([]);
    }
  };

  // Fetch candidate's interview history
  const fetchCandidateInterviews = async (candidateId: number) => {
    try {
      const data = await apiService.getCandidateInterviews(candidateId);
      setCandidateInterviews(
        Array.isArray(data) ? data : data?.interviews || [],
      );
    } catch (error) {
      console.error("Failed to fetch candidate interviews:", error);
      setCandidateInterviews([]);
    }
  };

  // Fetch vacancy's interviews
  const fetchVacancyInterviews = async (vacancyId: number) => {
    try {
      const data = await apiService.getVacancyInterviews(vacancyId);
      setVacancyInterviews(Array.isArray(data) ? data : data?.interviews || []);
    } catch (error) {
      console.error("Failed to fetch vacancy interviews:", error);
      setVacancyInterviews([]);
    }
  };

  useEffect(() => {
    // Initial fetch of all necessary data
    fetchVacancies();
    fetchCandidates();
    fetchInterviews();
    fetchEmployees();
  }, [selectedDepartment, selectedStatus]);

  useEffect(() => {
    // Refresh data when switching tabs as a fallback
    if (activeTab === "vacancies") {
      fetchVacancies();
    } else if (activeTab === "candidates") {
      fetchCandidates();
    } else if (activeTab === "interviews") {
      fetchInterviews();
      fetchEmployees();
    }
  }, [activeTab]);

  // Reset pagination on filter change
  useEffect(() => {
    setVacancyPage(1);
  }, [searchQuery, selectedDepartment, selectedStatus]);

  useEffect(() => {
    setCandidatePage(1);
  }, [searchQuery, selectedStatus]);

  useEffect(() => {
    setInterviewPage(1);
  }, [searchQuery, selectedStatus]);

  const filteredVacancies = useMemo(() => {
    return vacancies.filter((vacancy) => {
      if (!vacancy) return false;
      const query = (searchQuery || "").toLowerCase();

      const matchesSearch =
        (vacancy.title || "").toLowerCase().includes(query) ||
        (vacancy.department || "").toLowerCase().includes(query) ||
        (vacancy.location || "").toLowerCase().includes(query) ||
        (vacancy.description || "").toLowerCase().includes(query);

      const matchesDepartment =
        selectedDepartment === "all" ||
        vacancy.department === selectedDepartment;
      const matchesStatus =
        selectedStatus === "all" || vacancy.status === selectedStatus;

      return matchesSearch && matchesDepartment && matchesStatus;
    });
  }, [vacancies, searchQuery, selectedDepartment, selectedStatus]);

  const paginatedVacancies = useMemo(() => {
    const start = (vacancyPage - 1) * vacancyRowsPerPage;
    return filteredVacancies.slice(start, start + vacancyRowsPerPage);
  }, [filteredVacancies, vacancyPage, vacancyRowsPerPage]);

  const filteredCandidates = useMemo(() => {
    return candidates.filter((candidate) => {
      if (!candidate) return false;
      const query = (searchQuery || "").toLowerCase();

      const matchesSearch =
        (candidate.name || "").toLowerCase().includes(query) ||
        (candidate.email || "").toLowerCase().includes(query) ||
        (candidate.vacancy_title || "").toLowerCase().includes(query) ||
        (candidate.phone || "").toLowerCase().includes(query);

      const matchesStatus =
        selectedStatus === "all" || candidate.status === selectedStatus;

      return matchesSearch && matchesStatus;
    });
  }, [candidates, searchQuery, selectedStatus]);

  const paginatedCandidates = useMemo(() => {
    const start = (candidatePage - 1) * candidateRowsPerPage;
    return filteredCandidates.slice(start, start + candidateRowsPerPage);
  }, [filteredCandidates, candidatePage, candidateRowsPerPage]);

  const filteredInterviews = useMemo(() => {
    return interviews.filter((interview) => {
      if (!interview) return false;
      const query = (searchQuery || "").toLowerCase();

      const matchesSearch =
        (interview.candidate_name || "").toLowerCase().includes(query) ||
        (interview.vacancy_title || "").toLowerCase().includes(query) ||
        (interview.round_type || "").toLowerCase().includes(query) ||
        (interview.location || "").toLowerCase().includes(query);

      const matchesStatus =
        selectedStatus === "all" || interview.status === selectedStatus;

      return matchesSearch && matchesStatus;
    });
  }, [interviews, searchQuery, selectedStatus]);

  const paginatedInterviews = useMemo(() => {
    const start = (interviewPage - 1) * interviewRowsPerPage;
    return filteredInterviews.slice(start, start + interviewRowsPerPage);
  }, [filteredInterviews, interviewPage, interviewRowsPerPage]);

  const hiringStats = useMemo(() => {
    return {
      openVacancies: vacancies.filter((v) => v.status === "open").length,
      totalCandidates: candidates.length,
      scheduledInterviews: interviews.filter((i) => i.status === "scheduled")
        .length,
      completedInterviews: interviews.filter((i) => i.status === "completed")
        .length,
    };
  }, [vacancies, candidates, interviews]);

  const updateVacancyField = <K extends keyof typeof vacancyFormData>(
    field: K,
    value: (typeof vacancyFormData)[K],
  ) => {
    setVacancyFormData((prev) => ({
      ...prev,
      [field]: value,
    }));

    if (
      (field === "title" ||
        field === "department" ||
        field === "location" ||
        field === "description" ||
        field === "salary_range" ||
        field === "responsibilities" ||
        field === "requirements" ||
        field === "nice_to_have_skills") &&
      typeof value === "string" &&
      value.trim()
    ) {
      const errorField: VacancyFormErrorField = field;
      setVacancyFormErrors((prev) => {
        if (!prev[errorField]) return prev;
        const next = { ...prev };
        delete next[errorField];
        return next;
      });
    }
  };

  const validateVacancyForm = (): boolean => {
    const errors: Partial<Record<VacancyFormErrorField, string>> = {};

    if (!vacancyFormData.title.trim()) {
      errors.title = "Job Title is required.";
    }
    if (!vacancyFormData.department.trim()) {
      errors.department = "Department is required.";
    }
    if (!vacancyFormData.location.trim()) {
      errors.location = "Location is required.";
    }
    if (!vacancyFormData.salary_range.trim()) {
      errors.salary_range = "Salary Range is required.";
    }
    if (!vacancyFormData.description.trim()) {
      errors.description = "Job Description is required.";
    }
    if (!vacancyFormData.responsibilities.trim()) {
      errors.responsibilities = "Responsibilities is required.";
    }
    if (!vacancyFormData.requirements.trim()) {
      errors.requirements = "Requirements is required.";
    }
    if (!vacancyFormData.nice_to_have_skills.trim()) {
      errors.nice_to_have_skills = "Nice-to-Have Skills is required.";
    }

    setVacancyFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const buildSanitizedVacancyPayload = (isUpdate = false) => {
    const optionalString = (val?: string | null) => {
      const trimmed = typeof val === "string" ? val.trim() : "";
      return trimmed ? trimmed : isUpdate ? null : undefined;
    };

    return {
      title: vacancyFormData.title.trim(),
      department: vacancyFormData.department.trim(),
      location: vacancyFormData.location.trim(),
      employment_type: vacancyFormData.employment_type,
      status: vacancyFormData.status,
      description: vacancyFormData.description.trim(),
      requirements: optionalString(vacancyFormData.requirements),
      responsibilities: optionalString(vacancyFormData.responsibilities),
      nice_to_have_skills: optionalString(vacancyFormData.nice_to_have_skills),
      salary_range: optionalString(vacancyFormData.salary_range),
      posted_on_linkedin: vacancyFormData.posted_on_linkedin,
      posted_on_naukri: vacancyFormData.posted_on_naukri,
      posted_on_indeed: vacancyFormData.posted_on_indeed,
      posted_on_other: vacancyFormData.posted_on_other,
    };
  };

  const handleCreateVacancy = async () => {
    if (!validateVacancyForm()) {
      toast({
        title: "Error",
        description: "Please fill in all required fields.",
        variant: "destructive",
      });
      return;
    }

    setIsCreating(true);
    try {
      await apiService.createVacancy(buildSanitizedVacancyPayload(false));
      toast({
        title: "Success",
        description: "Vacancy created successfully",
      });
      setIsVacancyDialogOpen(false);
      resetVacancyForm();
      fetchVacancies();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to create vacancy",
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateVacancy = async () => {
    if (!selectedVacancy) return;

    if (!validateVacancyForm()) {
      toast({
        title: "Error",
        description: "Please fill in all required fields.",
        variant: "destructive",
      });
      return;
    }

    setIsUpdating(true);
    try {
      await apiService.updateVacancy(
        selectedVacancy.vacancy_id,
        buildSanitizedVacancyPayload(true),
      );
      toast({
        title: "Success",
        description: "Vacancy updated successfully",
      });
      setIsVacancyDialogOpen(false);
      setSelectedVacancy(null);
      resetVacancyForm();
      fetchVacancies();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update vacancy",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteVacancy = async (vacancyId: number) => {
    if (!confirm("Are you sure you want to delete this vacancy?")) return;

    setIsDeleting(vacancyId);
    try {
      await apiService.deleteVacancy(vacancyId);
      toast({
        title: "Success",
        description: "Vacancy deleted successfully",
      });
      fetchVacancies();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete vacancy",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(null);
    }
  };

  const handlePostToSocialMedia = async () => {
    if (!selectedVacancy || socialMediaData.platforms.length === 0) {
      toast({
        title: "Error",
        description: "Please select at least one platform",
        variant: "destructive",
      });
      return;
    }

    try {
      await apiService.postVacancyToSocialMedia(
        selectedVacancy.vacancy_id,
        socialMediaData.platforms,
        socialMediaData.links,
      );
      toast({
        title: "Success",
        description: "Vacancy posted to social media platforms",
      });
      setIsSocialMediaDialogOpen(false);
      setSocialMediaData({ platforms: [], links: {} });
      fetchVacancies();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to post to social media",
        variant: "destructive",
      });
    }
  };

  const handleUpdateCandidateStatus = async (
    candidateId: number,
    newStatus: string,
  ) => {
    try {
      await apiService.updateCandidateStatus(candidateId, newStatus);
      toast({
        title: "Success",
        description: "Candidate status updated",
      });
      fetchCandidates();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update candidate status",
        variant: "destructive",
      });
    }
  };

  const handleCreateCandidate = async () => {
    if (
      !candidateFormData.first_name ||
      !candidateFormData.last_name ||
      !candidateFormData.email ||
      !candidateFormData.vacancy_id ||
      !candidateFormData.phone
    ) {
      toast({
        title: "Error",
        description:
          "Please fill in all required fields, including phone number",
        variant: "destructive",
      });
      return;
    }

    // Mobile number validation (Starting with 6, 7, 8, 9 and exactly 10 digits)
    const mobileRegex = /^[6-9]\d{9}$/;
    if (!mobileRegex.test(candidateFormData.phone)) {
      toast({
        title: "Invalid Mobile Number",
        description:
          "Mobile number must be 10 digits and start with 6, 7, 8, or 9",
        variant: "destructive",
      });
      return;
    }

    // Email validation (Must be @gmail.com)
    if (!candidateFormData.email.toLowerCase().endsWith("@gmail.com")) {
      toast({
        title: "Invalid Email",
        description: "Only @gmail.com email addresses are allowed",
        variant: "destructive",
      });
      return;
    }

    // Duplicate mobile number check
    const isDuplicatePhone = candidates.some(
      (c) => c.phone === candidateFormData.phone,
    );
    if (isDuplicatePhone) {
      toast({
        title: "Duplicate Mobile Number",
        description: "A candidate with this mobile number already exists",
        variant: "destructive",
      });
      return;
    }

    setIsCreating(true);
    try {
      const payload = {
        ...candidateFormData,
        name: `${candidateFormData.first_name} ${candidateFormData.last_name}`,
      };
      await apiService.createCandidate(
        payload,
        candidateResumeFile || undefined,
      );
      toast({
        title: "Success",
        description: "Candidate created successfully",
      });
      setIsCandidateDialogOpen(false);
      resetCandidateForm();
      fetchCandidates();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to create candidate",
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateCandidate = async () => {
    if (!selectedCandidate) return;

    if (
      !candidateFormData.first_name ||
      !candidateFormData.last_name ||
      !candidateFormData.email ||
      !candidateFormData.vacancy_id ||
      !candidateFormData.phone
    ) {
      toast({
        title: "Error",
        description:
          "Please fill in all required fields, including phone number",
        variant: "destructive",
      });
      return;
    }

    // Mobile number validation (Starting with 6, 7, 8, 9 and exactly 10 digits)
    const mobileRegex = /^[6-9]\d{9}$/;
    if (!mobileRegex.test(candidateFormData.phone)) {
      toast({
        title: "Invalid Mobile Number",
        description:
          "Mobile number must be 10 digits and start with 6, 7, 8, or 9",
        variant: "destructive",
      });
      return;
    }

    // Email validation (Must be @gmail.com, allow existing if unchanged)
    const isNewEmail =
      candidateFormData.email.toLowerCase() !==
      selectedCandidate.email.toLowerCase();
    if (
      isNewEmail &&
      !candidateFormData.email.toLowerCase().endsWith("@gmail.com")
    ) {
      toast({
        title: "Invalid Email",
        description:
          "Only @gmail.com email addresses are allowed for new entries",
        variant: "destructive",
      });
      return;
    }

    setIsUpdating(true);
    try {
      const payload = {
        ...candidateFormData,
        vacancy_id: Number(candidateFormData.vacancy_id),
        name: `${candidateFormData.first_name} ${candidateFormData.last_name}`,
      };

      // Check for duplicate mobile number (excluding current candidate)
      if (candidateFormData.phone) {
        const isDuplicatePhone = candidates.some(
          (c) =>
            c.phone === candidateFormData.phone &&
            c.candidate_id !== selectedCandidate.candidate_id,
        );
        if (isDuplicatePhone) {
          toast({
            title: "Duplicate Mobile Number",
            description: "A candidate with this mobile number already exists",
            variant: "destructive",
          });
          setIsUpdating(false);
          return;
        }
      }

      await apiService.updateCandidate(selectedCandidate.candidate_id, payload);

      // Only call resume update API if a new file is uploaded or the external URL has changed
      const resumeUrlChanged =
        (candidateFormData.resume_external_url || "") !==
        (selectedCandidate.resume_external_url || "");

      if (candidateResumeFile || resumeUrlChanged) {
        await apiService.updateCandidateResume(
          selectedCandidate.candidate_id,
          candidateResumeFile || undefined,
          candidateFormData.resume_external_url,
        );
      }

      toast({
        title: "Success",
        description: "Candidate updated successfully",
      });
      setIsCandidateDialogOpen(false);
      resetCandidateForm();
      setSelectedCandidate(null);
      fetchCandidates();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update candidate",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleShortlistCandidate = async () => {
    if (
      !selectedCandidate ||
      !shortlistFormData.interview_date ||
      (shortlistFormData.panel_members.length === 0 &&
        !shortlistFormData.interviewer_name)
    ) {
      toast({
        title: "Error",
        description:
          "Please provide interview date and at least one interviewer",
        variant: "destructive",
      });
      return;
    }

    setIsUpdating(true);
    try {
      // If we have panel members, derive interviewer_name from them if not set
      let finalInterviewerName = shortlistFormData.interviewer_name;
      if (shortlistFormData.panel_members.length > 0) {
        const names = shortlistFormData.panel_members.map((id) => {
          const emp = allEmployees.find(
            (e) => Number(e.id || e.user_id) === Number(id),
          );
          return emp ? emp.name : "Unknown";
        });
        finalInterviewerName = names.join(", ");
      }

      const payload = {
        ...shortlistFormData,
        interviewer_name: finalInterviewerName,
      };

      await apiService.shortlistCandidate(
        selectedCandidate.candidate_id,
        payload,
      );

      // Explicitly update status to 'interview' to ensure it's reflected
      try {
        await apiService.updateCandidateStatus(
          selectedCandidate.candidate_id,
          "interview",
        );
      } catch (statusError) {
        console.warn(
          "Failed to explicitly update status after shortlist:",
          statusError,
        );
        // Non-fatal error, the shortlist might have worked
      }

      toast({
        title: "Success",
        description: "Candidate scheduled for interview successfully",
      });
      setIsShortlistDialogOpen(false);
      fetchCandidates();
    } catch (error: any) {
      console.error("Shortlist error:", error);
      toast({
        title: "Error",
        description: error.message || "Failed to schedule interview",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleUpdateResume = async () => {
    if (
      !selectedCandidate ||
      (!newResumeFile && !resumeUpdateData.resume_external_url)
    ) {
      toast({
        title: "Error",
        description: "Please provide a file or an external URL",
        variant: "destructive",
      });
      return;
    }

    setIsUpdating(true);
    try {
      await apiService.updateCandidateResume(
        selectedCandidate.candidate_id,
        newResumeFile || undefined,
        resumeUpdateData.resume_external_url,
      );
      toast({
        title: "Success",
        description: "Resume updated successfully",
      });
      setIsUpdateResumeDialogOpen(false);
      setNewResumeFile(null);
      setResumeUpdateData({ resume_external_url: "" });
      fetchCandidates();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update resume",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteCandidate = async (candidateId: number) => {
    if (!confirm("Are you sure you want to delete this candidate?")) return;

    setIsDeleting(candidateId);
    try {
      await apiService.deleteCandidate(candidateId);
      toast({
        title: "Success",
        description: "Candidate deleted successfully",
      });
      fetchCandidates();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete candidate",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(null);
    }
  };

  const handleCreateInterview = async () => {
    const {
      candidate_id,
      vacancy_id,
      start_time,
      end_time,
      mode,
      location,
      round_type,
      interviewer_name,
      duration_minutes,
      notes,
      status,
    } = interviewFormData;

    if (
      !candidate_id ||
      !vacancy_id ||
      !start_time ||
      !end_time ||
      !round_type ||
      (!interviewer_name && interviewFormData.panel_members.length === 0)
    ) {
      toast({
        title: "Error",
        description:
          "Please fill in all required fields (Candidate, Start Time, End Time, Round, and at least one Interviewer)",
        variant: "destructive",
      });
      return;
    }

    const startDate = parseISTDateTimeLocal(start_time);
    const endDate = parseISTDateTimeLocal(end_time);

    if (!startDate || !endDate) {
      toast({
        title: "Error",
        description: "Invalid dates selected",
        variant: "destructive",
      });
      return;
    }

    if (startDate.getTime() >= endDate.getTime()) {
      toast({
        title: "Error",
        description: "End time must be after start time",
        variant: "destructive",
      });
      return;
    }

    const startTimeIso = toISTDateTimeISO(startDate);
    const endTimeIso = toISTDateTimeISO(endDate);
    if (!startTimeIso || !endTimeIso) {
      toast({
        title: "Error",
        description: "Invalid dates selected",
        variant: "destructive",
      });
      return;
    }

    setIsCreating(true);
    try {
      // Precise payload as per USER spec
      const payload = {
        candidate_id: parseInt(candidate_id),
        vacancy_id: parseInt(vacancy_id),
        start_time: startTimeIso,
        end_time: endTimeIso,
        mode,
        location,
        round_type,
        panel_members: interviewFormData.panel_members,
      };

      await apiService.createInterview(payload);
      toast({
        title: "Success",
        description: "Interview scheduled successfully",
      });
      setIsInterviewDialogOpen(false);
      resetInterviewForm();
      fetchInterviews();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to schedule interview",
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateInterview = async () => {
    if (!selectedInterview) return;

    const {
      candidate_id,
      vacancy_id,
      start_time,
      end_time,
      mode,
      location,
      round_type,
      interviewer_name,
      duration_minutes,
      notes,
      status,
    } = interviewFormData;

    if (
      !start_time ||
      !end_time ||
      !round_type ||
      (!interviewer_name && interviewFormData.panel_members.length === 0)
    ) {
      toast({
        title: "Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    const startDate = parseISTDateTimeLocal(start_time);
    const endDate = parseISTDateTimeLocal(end_time);

    if (!startDate || !endDate) {
      toast({
        title: "Error",
        description: "Invalid dates selected",
        variant: "destructive",
      });
      return;
    }

    if (startDate.getTime() >= endDate.getTime()) {
      toast({
        title: "Error",
        description: "End time must be after start time",
        variant: "destructive",
      });
      return;
    }

    const originalStartLocal = selectedInterview?.start_time
      ? toISTDateTimeLocalValue(selectedInterview.start_time, {
          assumeNaiveIST: true,
        })
      : "";
    const originalEndLocal = selectedInterview?.end_time
      ? toISTDateTimeLocalValue(selectedInterview.end_time, {
          assumeNaiveIST: true,
        })
      : "";

    const startTimeIso =
      originalStartLocal && start_time === originalStartLocal
        ? toISTDateTimeISO(selectedInterview.start_time, {
            assumeNaiveIST: true,
          })
        : toISTDateTimeISO(startDate);
    const endTimeIso =
      originalEndLocal && end_time === originalEndLocal
        ? toISTDateTimeISO(selectedInterview.end_time, {
            assumeNaiveIST: true,
          })
        : toISTDateTimeISO(endDate);

    if (!startTimeIso || !endTimeIso) {
      toast({
        title: "Error",
        description: "Invalid dates selected",
        variant: "destructive",
      });
      return;
    }

    setIsUpdating(true);
    try {
      // Precise payload as per USER spec
      const payload = {
        start_time: startTimeIso,
        end_time: endTimeIso,
        mode,
        location,
        round_type,
        status,
        notes,
        panel_members: interviewFormData.panel_members,
      };

      await apiService.updateInterview(selectedInterview.interview_id, payload);
      toast({
        title: "Success",
        description: "Interview updated successfully",
      });
      setIsInterviewDialogOpen(false);
      setSelectedInterview(null);
      resetInterviewForm();
      fetchInterviews();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update interview",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteInterview = async (interviewId: number) => {
    if (!confirm("Are you sure you want to delete this interview?")) return;

    setIsDeleting(interviewId);
    try {
      await apiService.deleteInterview(interviewId);
      toast({
        title: "Success",
        description: "Interview deleted successfully",
      });
      fetchInterviews();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete interview",
        variant: "destructive",
      });
    } finally {
      setIsDeleting(null);
    }
  };

  const handleUpdateInterviewStatus = async (
    interviewId: number,
    newStatus: string,
  ) => {
    try {
      await apiService.updateInterviewStatus(interviewId, newStatus);
      toast({
        title: "Success",
        description: "Interview status updated",
      });
      fetchInterviews();
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update interview status",
        variant: "destructive",
      });
    }
  };

  const fetchFeedbackList = async (interviewId: number) => {
    try {
      const data = await apiService.getInterviewFeedback(interviewId);
      const feedbackData = Array.isArray(data) ? data : data?.feedback || [];

      const mappedFeedback = feedbackData.map((f: any) => ({
        ...f,
        feedback_id: f.id || f.feedback_id,
        interviewer_name: f.panel_member_name || f.interviewer_name,
      }));

      setFeedback(mappedFeedback);
    } catch (error: any) {
      console.error("Failed to fetch feedback:", error);
      setFeedback([]);
    }
  };

  const handleCreateFeedback = async () => {
    if (!selectedInterview) return;

    if (!feedbackFormData.feedback_summary) {
      toast({
        title: "Error",
        description: "Feedback summary is required",
        variant: "destructive",
      });
      return;
    }

    const finalFeedbackData = {
      ...feedbackFormData,
      rating:
        (Number(feedbackFormData.technical_rating || 0) +
          Number(feedbackFormData.communication_rating || 0)) /
        2,
    };

    setIsCreating(true);
    try {
      await apiService.createInterviewFeedback(
        selectedInterview.interview_id,
        finalFeedbackData,
      );
      toast({
        title: "Success",
        description: "Feedback submitted successfully",
      });
      setIsFeedbackDialogOpen(false);
      resetFeedbackForm();
      fetchFeedbackList(selectedInterview.interview_id);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to submit feedback",
        variant: "destructive",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateFeedback = async () => {
    if (!selectedFeedback || !selectedInterview) return;

    if (!feedbackFormData.feedback_summary) {
      toast({
        title: "Error",
        description: "Feedback summary is required",
        variant: "destructive",
      });
      return;
    }

    const finalFeedbackData = {
      ...feedbackFormData,
      rating:
        (Number(feedbackFormData.technical_rating || 0) +
          Number(feedbackFormData.communication_rating || 0)) /
        2,
    };

    setIsUpdating(true);
    try {
      await apiService.updateInterviewFeedback(
        selectedInterview.interview_id,
        selectedFeedback.feedback_id,
        finalFeedbackData,
      );
      toast({
        title: "Success",
        description: "Feedback updated successfully",
      });
      setIsFeedbackDialogOpen(false);
      setSelectedFeedback(null);
      resetFeedbackForm();
      fetchFeedbackList(selectedInterview.interview_id);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to update feedback",
        variant: "destructive",
      });
    } finally {
      setIsUpdating(false);
    }
  };

  const handleDeleteFeedback = async (feedbackId: number) => {
    if (!confirm("Are you sure you want to delete this feedback?")) return;
    if (!selectedInterview) return;

    try {
      await apiService.deleteInterviewFeedback(
        selectedInterview.interview_id,
        feedbackId,
      );
      toast({
        title: "Success",
        description: "Feedback deleted successfully",
      });
      fetchFeedbackList(selectedInterview.interview_id);
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Failed to delete feedback",
        variant: "destructive",
      });
    }
  };

  const resetInterviewForm = () => {
    setInterviewFormData({
      candidate_id: "",
      vacancy_id: "",
      start_time: "",
      end_time: "",
      mode: "remote",
      location: "",
      round_type: "Technical",
      interviewer_name: "",
      duration_minutes: 60,
      panel_members: [],
      status: "scheduled",
      notes: "",
    });
  };

  const resetFeedbackForm = () => {
    setFeedbackFormData({
      rating: 3,
      feedback_summary: "",
      technical_rating: 3,
      communication_rating: 3,
      strengths: "",
      weaknesses: "",
      recommendation: "hold",
      comments: "",
    });
  };

  const resetCandidateForm = () => {
    setCandidateFormData({
      first_name: "",
      last_name: "",
      email: "",
      phone: "",
      vacancy_id: "",
      resume_external_url: "",
      status: "applied",
    });
    setCandidateResumeFile(null);
  };

  const resetVacancyForm = () => {
    setVacancyFormData({
      title: "",
      department: user?.role === "hr" ? user.department || "" : "",
      description: "",
      requirements: "",
      responsibilities: "",
      nice_to_have_skills: "",
      location: "",
      employment_type: "full-time",
      salary_range: "",
      status: "open",
      posted_on_linkedin: false,
      posted_on_naukri: false,
      posted_on_indeed: false,
      posted_on_other: false,
    });
    setVacancyFormErrors({});
  };

  const applyFormatting = (
    field: RichTextField,
    format: "bold" | "bullet" | "number",
  ) => {
    const ref = richTextRefs[field].current;
    if (!ref) return;
    const textarea = ref;
    const value = textarea.value;
    const selectionStart = textarea.selectionStart ?? value.length;
    const selectionEnd = textarea.selectionEnd ?? value.length;

    let newValue = value;
    let newCursorPos = selectionEnd;

    if (format === "bold") {
      const selected = value.slice(selectionStart, selectionEnd) || "bold text";
      const wrapped = `**${selected}**`;
      newValue =
        value.slice(0, selectionStart) + wrapped + value.slice(selectionEnd);
      newCursorPos = selectionStart + wrapped.length;
    } else {
      const selectedText = value.slice(selectionStart, selectionEnd);
      if (selectedText) {
        const lines = selectedText.split(/\r?\n/);
        const formatted = lines
          .map((line) => {
            const trimmed = line.trim();
            if (format === "bullet" && /^•\s+/.test(trimmed)) return line;
            if (format === "number" && /^\d+\.\s+/.test(trimmed)) return line;
            const content = trimmed.length ? trimmed : "List item";
            return format === "bullet" ? `• ${content}` : `1. ${content}`;
          })
          .join("\n");
        newValue =
          value.slice(0, selectionStart) +
          formatted +
          value.slice(selectionEnd);
        newCursorPos = selectionStart + formatted.length;
      } else {
        const needsNewLine =
          selectionStart !== 0 &&
          value.slice(0, selectionStart).slice(-1) !== "\n";
        const prefix = needsNewLine ? "\n" : "";
        const addition = format === "bullet" ? `${prefix}• ` : `${prefix}1. `;
        newValue =
          value.slice(0, selectionStart) + addition + value.slice(selectionEnd);
        newCursorPos = selectionStart + addition.length;
      }
    }

    setVacancyFormData((prev) => ({
      ...prev,
      [field]: newValue,
    }));
    if (newValue.trim()) {
      setVacancyFormErrors((prev) => {
        if (!prev[field]) return prev;
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }

    requestAnimationFrame(() => {
      textarea.focus();
      textarea.selectionStart = textarea.selectionEnd = newCursorPos;
    });
  };

  const renderFormattingToolbar = (field: RichTextField) => (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>Formatting:</span>
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => applyFormatting(field, "bold")}
          className="rounded border border-slate-300 px-2 py-0.5 font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          aria-label="Bold"
        >
          B
        </button>
        <button
          type="button"
          onClick={() => applyFormatting(field, "bullet")}
          className="rounded border border-slate-300 px-2 py-0.5 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          aria-label="Bullet list"
        >
          •
        </button>
        <button
          type="button"
          onClick={() => applyFormatting(field, "number")}
          className="rounded border border-slate-300 px-2 py-0.5 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-100 dark:hover:bg-slate-800"
          aria-label="Numbered list"
        >
          1.
        </button>
      </div>
    </div>
  );

  const renderRichText = (content?: string) => {
    if (!content) return null;

    const escapeHtml = (str: string) =>
      str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const formatInline = (line: string) =>
      escapeHtml(line).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

    const blocks: React.ReactNode[] = [];
    let listBuffer: string[] = [];
    let listType: "ul" | "ol" | null = null;

    const flushList = () => {
      if (!listType || listBuffer.length === 0) {
        listBuffer = [];
        listType = null;
        return;
      }

      const ListTag = listType === "ul" ? "ul" : "ol";
      blocks.push(
        <ListTag
          key={`list-${blocks.length}`}
          className={
            listType === "ul"
              ? "list-disc pl-5 text-sm space-y-1 break-words [overflow-wrap:anywhere] [word-break:break-word]"
              : "list-decimal pl-5 text-sm space-y-1 break-words [overflow-wrap:anywhere] [word-break:break-word]"
          }
        >
          {listBuffer.map((item, idx) => (
            <li
              key={`item-${idx}`}
              className="break-words [overflow-wrap:anywhere] [word-break:break-word]"
              dangerouslySetInnerHTML={{ __html: item }}
            />
          ))}
        </ListTag>,
      );
      listBuffer = [];
      listType = null;
    };

    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      const isBullet = trimmed.startsWith("• ");
      const numberMatch = trimmed.match(/^(\d+)\.\s+/);

      if (isBullet || numberMatch) {
        const currentType = isBullet ? "ul" : "ol";
        if (listType && listType !== currentType) {
          flushList();
        }
        listType = currentType;
        const text = isBullet
          ? trimmed.slice(2)
          : trimmed.replace(/^(\d+)\.\s+/, "");
        listBuffer.push(formatInline(text));
        return;
      }

      flushList();
      if (trimmed.length === 0) {
        blocks.push(
          <p key={`empty-${idx}`} className="text-sm">
            &nbsp;
          </p>,
        );
      } else {
        blocks.push(
          <p
            key={`p-${idx}`}
            className="whitespace-pre-wrap text-sm break-words [overflow-wrap:anywhere] [word-break:break-word]"
            dangerouslySetInnerHTML={{ __html: formatInline(line) }}
          />,
        );
      }
    });

    flushList();

    return (
      <div className="mt-1 space-y-1 min-w-0 break-words [overflow-wrap:anywhere] [word-break:break-word]">
        {blocks}
      </div>
    );
  };

  const openEditDialog = (vacancy: Vacancy) => {
    setSelectedVacancy(vacancy);
    setVacancyFormData({
      title: vacancy.title,
      department: vacancy.department,
      description: vacancy.description,
      requirements: vacancy.requirements || "",
      responsibilities: vacancy.responsibilities || "",
      nice_to_have_skills: vacancy.nice_to_have_skills || "",
      location: vacancy.location,
      employment_type: vacancy.employment_type,
      salary_range: vacancy.salary_range || "",
      status: vacancy.status,
      posted_on_linkedin: vacancy.posted_on_linkedin ?? false,
      posted_on_naukri: vacancy.posted_on_naukri ?? false,
      posted_on_indeed: vacancy.posted_on_indeed ?? false,
      posted_on_other: vacancy.posted_on_other ?? false,
    });
    setVacancyFormErrors({});
    setIsVacancyDialogOpen(true);
  };

  const openViewDialog = (vacancy: Vacancy) => {
    setSelectedVacancy(vacancy);
    fetchVacancyInterviews(vacancy.vacancy_id);
    setIsViewVacancyDialogOpen(true);
  };

  const openSocialMediaDialog = (vacancy: Vacancy) => {
    setSelectedVacancy(vacancy);
    setIsSocialMediaDialogOpen(true);
  };

  const getStatusBadge = (status: string) => {
    if (!status)
      return (
        <span
          style={{
            fontFamily: "Inter, system-ui, -apple-system, sans-serif",
            color: "#000000",
            fontSize: "14px",
            fontWeight: "bold",
          }}
        >
          Unknown
        </span>
      );

    const colors: Record<string, string> = {
      open: "#16A34A", // Green
      closed: "#DC2626", // Red
      "on-hold": "#EAB308", // Yellow
      applied: "#4B5563", // Gray
      screening: "#4B5563",
      interview: "#2563EB", // Blue
      offered: "#2563EB",
      rejected: "#DC2626",
      hired: "#16A34A",
      withdrawn: "#4B5563",
    };

    return (
      <span
        style={{
          fontFamily: "Inter, system-ui, -apple-system, sans-serif",
          color: colors[status] || "#000000",
          fontSize: "14px",
          fontWeight: "bold",
        }}
        className="capitalize"
      >
        {status.replace("-", " ")}
      </span>
    );
  };

  const getSocialMediaLinks = (vacancy: Vacancy) => {
    if (!vacancy.social_media_links) return {};
    try {
      return JSON.parse(vacancy.social_media_links);
    } catch {
      return {};
    }
  };

  const isAdmin = user?.role === "admin";
  const isHR = user?.role === "hr";

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-md border-2 border-[#000000]">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="h-12 w-12 shrink-0 rounded-2xl bg-blue-600 dark:bg-blue-500 flex items-center justify-center">
              <Briefcase className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "30px",
                  fontWeight: "bold",
                }}
              >
                Hiring Management
              </h1>
              <p
                style={{
                  fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                  color: "#000000",
                  fontSize: "14px",
                }}
                className="mt-1"
              >
                Create modern job posts, track candidates, and coordinate your
                hiring pipeline.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {activeTab === "vacancies" && (
              <Button
                className="gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white shadow-md shadow-blue-200 dark:shadow-none transition-all hover:scale-[1.02]"
                onClick={() => {
                  resetVacancyForm();
                  setSelectedVacancy(null);
                  setIsVacancyDialogOpen(true);
                }}
              >
                <Plus className="h-5 w-5" />
                <span className="text-xs sm:text-sm">New Vacancy</span>
              </Button>
            )}

            {activeTab === "candidates" && (
              <Button
                className="gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-200 dark:shadow-none transition-all hover:scale-[1.02]"
                onClick={() => {
                  setSelectedCandidate(null);
                  resetCandidateForm();
                  setIsCandidateDialogOpen(true);
                }}
              >
                <Plus className="h-5 w-5" />
                <span className="text-xs sm:text-sm">New Candidate</span>
              </Button>
            )}

            {activeTab === "interviews" && (
              <Button
                className="gap-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white shadow-md shadow-violet-200 dark:shadow-none transition-all hover:scale-[1.02]"
                onClick={() => {
                  resetInterviewForm();
                  setSelectedInterview(null);
                  setIsInterviewDialogOpen(true);
                }}
              >
                <Calendar className="h-5 w-5" />
                <span className="text-xs sm:text-sm">Schedule Interview</span>
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 items-stretch">
        <SummaryCard
          title="Open Vacancies"
          value={hiringStats.openVacancies}
          icon={Briefcase}
          iconColor="text-blue-600"
          iconBg="bg-blue-50"
          onClick={() => {
            setActiveTab("vacancies");
            setSelectedStatus("open");
          }}
        />
        <SummaryCard
          title="Total Candidates"
          value={hiringStats.totalCandidates}
          icon={Users}
          iconColor="text-indigo-600"
          iconBg="bg-indigo-50"
          onClick={() => {
            setActiveTab("candidates");
            setSelectedStatus("all");
          }}
        />
        <SummaryCard
          title="Scheduled Interviews"
          value={hiringStats.scheduledInterviews}
          icon={Calendar}
          iconColor="text-violet-600"
          iconBg="bg-violet-50"
          onClick={() => {
            setActiveTab("interviews");
            setSelectedStatus("scheduled");
          }}
        />
        <SummaryCard
          title="Completed Interviews"
          value={hiringStats.completedInterviews}
          icon={CalendarCheck}
          iconColor="text-emerald-600"
          iconBg="bg-emerald-50"
          onClick={() => {
            setActiveTab("interviews");
            setSelectedStatus("completed");
          }}
        />
      </div>

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="space-y-4"
      >
        <TabsList className="grid w-full max-w-4xl grid-cols-3 h-[50px] rounded-full bg-white dark:bg-slate-900 p-1.5 mx-auto border border-black gap-2">
          <TabsTrigger
            value="vacancies"
            className="flex-1 h-full rounded-full border border-slate-300 bg-white dark:bg-slate-900 text-black dark:text-slate-100 text-sm sm:text-base font-medium data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:border-blue-600 data-[state=active]:shadow-sm transition-all"
          >
            <Briefcase className="mr-1.5 h-4 w-4 shrink-0" />
            Vacancies
          </TabsTrigger>
          <TabsTrigger
            value="candidates"
            className="flex-1 h-full rounded-full border border-slate-300 bg-white dark:bg-slate-900 text-black dark:text-slate-100 text-sm sm:text-base font-medium data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:border-blue-600 data-[state=active]:shadow-sm transition-all"
          >
            <Users className="mr-1.5 h-4 w-4 shrink-0" />
            Candidates
          </TabsTrigger>
          <TabsTrigger
            value="interviews"
            className="flex-1 h-full rounded-full border border-slate-300 bg-white dark:bg-slate-900 text-black dark:text-slate-100 text-sm sm:text-base font-medium data-[state=active]:bg-blue-600 data-[state=active]:text-white data-[state=active]:border-blue-600 data-[state=active]:shadow-sm transition-all"
          >
            <Calendar className="mr-1.5 h-4 w-4 shrink-0" />
            Interviews
          </TabsTrigger>
        </TabsList>

        {/* Vacancies Tab */}
        <TabsContent value="vacancies" className="space-y-4">
          {/* Filters */}
          <Card className="border-2 border-[#000000] shadow-sm bg-white dark:bg-slate-900">
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex-1 min-w-0">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      aria-label="Search vacancies"
                      placeholder="Search vacancies..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-10 border-2 border-[#000000]"
                      style={{
                        fontFamily:
                          "Inter, system-ui, -apple-system, sans-serif",
                        color: "#000000",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                </div>
                {isAdmin && (
                  <Select
                    value={selectedDepartment}
                    onValueChange={setSelectedDepartment}
                  >
                    <SelectTrigger
                      aria-label="Filter by department"
                      className="w-full sm:w-[180px] bg-white dark:bg-slate-950 border-2 border-[#000000]"
                      style={{
                        fontFamily:
                          "Inter, system-ui, -apple-system, sans-serif",
                        color: "#000000",
                        fontSize: "14px",
                      }}
                    >
                      <SelectValue placeholder="All Departments" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Departments</SelectItem>
                      {normalizeDepartmentNames(departments).map((dept) => (
                        <SelectItem key={dept} value={dept}>
                          {dept}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Select
                  value={selectedStatus}
                  onValueChange={setSelectedStatus}
                >
                  <SelectTrigger
                    aria-label="Filter by status"
                    className="w-full sm:w-[180px] bg-white dark:bg-slate-950 border-2 border-[#000000]"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                  >
                    <SelectValue placeholder="All Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="closed">Closed</SelectItem>
                    <SelectItem value="on-hold">On Hold</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Vacancies Table */}
          <Card className="border-2 border-[#000000] shadow-lg rounded-[2rem] overflow-hidden bg-white dark:bg-slate-900">
            <CardHeader className="border-b bg-slate-50 dark:bg-slate-800 rounded-t-3xl">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "16px",
                      fontWeight: "bold",
                    }}
                  >
                    Job Vacancies
                  </CardTitle>
                  <p
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                    className="mt-1"
                  >
                    Overview of all open roles and hiring progress.
                  </p>
                </div>
                <span
                  style={{
                    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                    color: "#000000",
                    fontSize: "12px",
                    fontWeight: "bold",
                  }}
                  className="hidden sm:inline-flex gap-1 items-center shrink-0"
                >
                  <Briefcase className="h-3.5 w-3.5" />
                  {filteredVacancies.length} roles
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-2 sm:p-4">
              {isLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : filteredVacancies.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No vacancies found
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <Table className="w-full min-w-[760px] lg:min-w-0 table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead
                          className="w-[22%] px-2.5 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          TITLE
                        </TableHead>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          DEPARTMENT
                        </TableHead>
                        <TableHead
                          className="w-[17%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          LOCATION
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          TYPE
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          CANDIDATES
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          STATUS
                        </TableHead>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          ACTIONS
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedVacancies.map((vacancy) => {
                        const locationText = (vacancy.location || "").trim();
                        return (
                          <TableRow key={vacancy.vacancy_id}>
                            <TableCell
                              className="w-[22%] px-2.5 py-3 text-center"
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              <div className="min-w-0 w-full flex justify-center">
                                <p
                                  className="w-full min-w-0 text-center line-clamp-2 break-words [overflow-wrap:anywhere] font-semibold text-slate-800 dark:text-slate-200"
                                  title={vacancy.title}
                                >
                                  {vacancy.title}
                                </p>
                              </div>
                            </TableCell>
                            <TableCell
                              className="w-[14%] px-2 py-3 text-center break-words [overflow-wrap:anywhere]"
                              title={vacancy.department}
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              {vacancy.department || "-"}
                            </TableCell>
                            <TableCell
                              className="w-[17%] px-2 py-3 text-center"
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              {locationText ? (
                                <div
                                  className="inline-flex items-center justify-center gap-1 max-w-full min-w-0"
                                  title={locationText}
                                >
                                  <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                  <span className="min-w-0 break-words [overflow-wrap:anywhere] line-clamp-2 text-center">
                                    {locationText}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-muted-foreground">-</span>
                              )}
                            </TableCell>
                            <TableCell
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                              className="w-[11%] px-2 py-3 text-center capitalize whitespace-nowrap"
                            >
                              {(vacancy.employment_type || "").replace(
                                "-",
                                " ",
                              ) || "-"}
                            </TableCell>
                            <TableCell
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                              className="w-[11%] px-2 py-3 text-center whitespace-nowrap font-medium"
                            >
                              {vacancy.candidates_count}
                            </TableCell>
                            <TableCell className="w-[11%] px-2 py-3 text-center whitespace-nowrap">
                              <div className="flex justify-center">
                                {getStatusBadge(vacancy.status)}
                              </div>
                            </TableCell>
                            <TableCell className="w-[14%] px-2 py-3 text-center whitespace-nowrap">
                              <div className="flex items-center justify-center gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => openViewDialog(vacancy)}
                                >
                                  <Eye className="h-4.5 w-4.5" />
                                </Button>

                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() => openEditDialog(vacancy)}
                                >
                                  <Edit className="h-4.5 w-4.5" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  onClick={() =>
                                    handleDeleteVacancy(vacancy.vacancy_id)
                                  }
                                  disabled={isDeleting === vacancy.vacancy_id}
                                >
                                  {isDeleting === vacancy.vacancy_id ? (
                                    <Loader2 className="h-4.5 w-4.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4.5 w-4.5 text-destructive" />
                                  )}
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
            {filteredVacancies.length > 0 && (
              <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800">
                <Pagination
                  currentPage={vacancyPage}
                  totalPages={Math.ceil(
                    filteredVacancies.length / vacancyRowsPerPage,
                  )}
                  totalItems={filteredVacancies.length}
                  itemsPerPage={vacancyRowsPerPage}
                  onPageChange={setVacancyPage}
                  onItemsPerPageChange={setVacancyRowsPerPage}
                  showItemsPerPage={true}
                />
              </div>
            )}
          </Card>
        </TabsContent>

        {/* Candidates Tab */}
        <TabsContent value="candidates" className="space-y-4">
          {/* Filters */}
          <Card className="border-2 border-[#000000] shadow-sm bg-white dark:bg-slate-900">
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex-1 min-w-0">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      aria-label="Search candidates"
                      placeholder="Search candidates..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-10 border-2 border-[#000000]"
                      style={{
                        fontFamily:
                          "Inter, system-ui, -apple-system, sans-serif",
                        color: "#000000",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                </div>
                <Select
                  value={selectedStatus}
                  onValueChange={setSelectedStatus}
                >
                  <SelectTrigger
                    aria-label="Filter candidates by status"
                    className="w-full sm:w-[180px] bg-white dark:bg-slate-950 border-2 border-[#000000]"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                  >
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="applied">Applied</SelectItem>
                    <SelectItem value="screening">Screening</SelectItem>
                    <SelectItem value="interview">Interview</SelectItem>
                    <SelectItem value="offered">Offered</SelectItem>
                    <SelectItem value="rejected">Rejected</SelectItem>
                    <SelectItem value="hired">Hired</SelectItem>
                    <SelectItem value="withdrawn">Withdrawn</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Candidates Table */}
          <Card className="border-2 border-[#000000] shadow-lg rounded-[2rem] overflow-hidden bg-white dark:bg-slate-900">
            <CardHeader className="border-b bg-slate-50 dark:bg-slate-800 rounded-t-3xl">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "16px",
                      fontWeight: "bold",
                    }}
                  >
                    Candidate Applications
                  </CardTitle>
                  <p
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                    className="mt-1"
                  >
                    Track applicants across stages and manage interviews.
                  </p>
                </div>
                <span
                  style={{
                    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                    color: "#000000",
                    fontSize: "12px",
                    fontWeight: "bold",
                  }}
                  className="hidden sm:inline-flex gap-1 items-center shrink-0"
                >
                  <Users className="h-3.5 w-3.5" />
                  {filteredCandidates.length} candidates
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-2 sm:p-4">
              {isLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : filteredCandidates.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No candidates found
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <Table className="w-full min-w-[820px] lg:min-w-0 table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          NAME
                        </TableHead>
                        <TableHead
                          className="w-[17%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          EMAIL
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          PHONE
                        </TableHead>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          POSITION
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          DEPARTMENT
                        </TableHead>
                        <TableHead
                          className="w-[10%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          APPLIED DATE
                        </TableHead>
                        <TableHead
                          className="w-[11%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          STATUS
                        </TableHead>
                        <TableHead
                          className="w-[12%] px-1.5 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          ACTIONS
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedCandidates.map((candidate) => (
                        <TableRow key={candidate.candidate_id}>
                          <TableCell
                            className="w-[14%] px-2 py-3 text-center"
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            <div className="min-w-0 w-full flex justify-center">
                              <p
                                className="w-full min-w-0 text-center line-clamp-2 break-words [overflow-wrap:anywhere] font-semibold text-slate-800 dark:text-slate-200"
                                title={candidate.name}
                              >
                                {candidate.name}
                              </p>
                            </div>
                          </TableCell>
                          <TableCell
                            className="w-[17%] px-2 py-3 text-center"
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            <span
                              className="block w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                              title={candidate.email}
                            >
                              {candidate.email}
                            </span>
                          </TableCell>
                          <TableCell
                            className="w-[11%] px-2 py-3 text-center whitespace-nowrap"
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            {candidate.phone || "-"}
                          </TableCell>
                          <TableCell
                            className="w-[14%] px-2 py-3 text-center"
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            <span
                              className="block w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                              title={candidate.vacancy_title || "-"}
                            >
                              {candidate.vacancy_title || "-"}
                            </span>
                          </TableCell>
                          <TableCell
                            className="w-[11%] px-2 py-3 text-center break-words [overflow-wrap:anywhere]"
                            title={candidate.vacancy_department || "-"}
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            {candidate.vacancy_department || "-"}
                          </TableCell>
                          <TableCell
                            className="w-[10%] px-2 py-3 text-center whitespace-nowrap"
                            style={{
                              fontFamily:
                                "Inter, system-ui, -apple-system, sans-serif",
                              color: "#000000",
                              fontSize: "13px",
                            }}
                          >
                            {candidate.applied_at
                              ? formatInstantInIST(
                                  candidate.applied_at,
                                  "MMM dd, yyyy",
                                  "N/A",
                                )
                              : "N/A"}
                          </TableCell>
                          <TableCell className="w-[11%] px-1.5 py-3 text-center">
                            <div className="flex justify-center w-full min-w-0">
                              <Select
                                value={candidate.status}
                                onValueChange={(value) =>
                                  handleUpdateCandidateStatus(
                                    candidate.candidate_id,
                                    value,
                                  )
                                }
                              >
                                <SelectTrigger
                                  style={{
                                    fontFamily:
                                      "Inter, system-ui, -apple-system, sans-serif",
                                    color: "#000000",
                                    fontSize: "13px",
                                  }}
                                  className="w-full max-w-[115px] h-8 border-2 border-[#000000]"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="applied">
                                    Applied
                                  </SelectItem>
                                  <SelectItem value="screening">
                                    Screening
                                  </SelectItem>
                                  <SelectItem value="interview">
                                    Interview
                                  </SelectItem>
                                  <SelectItem value="offered">
                                    Offered
                                  </SelectItem>
                                  <SelectItem value="rejected">
                                    Rejected
                                  </SelectItem>
                                  <SelectItem value="hired">Hired</SelectItem>
                                  <SelectItem value="withdrawn">
                                    Withdrawn
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </TableCell>
                          <TableCell className="w-[12%] px-1.5 py-3 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-0.5">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={async () => {
                                  try {
                                    const fullCandidate =
                                      await apiService.getCandidate(
                                        candidate.candidate_id,
                                      );
                                    setSelectedCandidate(
                                      fullCandidate || candidate,
                                    );
                                    fetchCandidateInterviews(
                                      candidate.candidate_id,
                                    );
                                    setIsViewCandidateDialogOpen(true);
                                  } catch (error) {
                                    console.error(
                                      "Failed to fetch candidate details:",
                                      error,
                                    );
                                    setSelectedCandidate(candidate);
                                    fetchCandidateInterviews(
                                      candidate.candidate_id,
                                    );
                                    setIsViewCandidateDialogOpen(true);
                                  }
                                }}
                                title="View Details"
                              >
                                <Eye className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => {
                                  setSelectedCandidate(candidate);
                                  const nParts = (candidate.name || "")
                                    .trim()
                                    .split(/\s+/);
                                  const fNm =
                                    candidate.first_name || nParts[0] || "";
                                  const lNm =
                                    candidate.last_name ||
                                    (nParts.length > 1
                                      ? nParts.slice(1).join(" ")
                                      : "");

                                  setCandidateFormData({
                                    first_name: fNm,
                                    last_name: lNm,
                                    email: candidate.email || "",
                                    phone: candidate.phone || "",
                                    vacancy_id: candidate.vacancy_id
                                      ? String(candidate.vacancy_id)
                                      : "",
                                    resume_external_url:
                                      candidate.resume_external_url || "",
                                    status: candidate.status || "applied",
                                  });
                                  setIsCandidateDialogOpen(true);
                                }}
                                title="Edit Candidate"
                              >
                                <Edit className="h-4 w-4 text-orange-500" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => {
                                  setSelectedCandidate(candidate);
                                  setResumeUpdateData({
                                    resume_external_url:
                                      candidate.resume_external_url || "",
                                  });
                                  setIsUpdateResumeDialogOpen(true);
                                }}
                                title="Update Resume"
                              >
                                <FileText className="h-4 w-4 text-green-600" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() =>
                                  handleDeleteCandidate(candidate.candidate_id)
                                }
                                disabled={isDeleting === candidate.candidate_id}
                                title="Delete Candidate"
                              >
                                {isDeleting === candidate.candidate_id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                )}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
            {filteredCandidates.length > 0 && (
              <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800">
                <Pagination
                  currentPage={candidatePage}
                  totalPages={Math.ceil(
                    filteredCandidates.length / candidateRowsPerPage,
                  )}
                  totalItems={filteredCandidates.length}
                  itemsPerPage={candidateRowsPerPage}
                  onPageChange={setCandidatePage}
                  onItemsPerPageChange={setCandidateRowsPerPage}
                  showItemsPerPage={true}
                />
              </div>
            )}
          </Card>
        </TabsContent>

        {/* Interviews Tab */}
        <TabsContent value="interviews" className="space-y-4">
          {/* Filters */}
          <Card className="border-2 border-[#000000] shadow-sm bg-white dark:bg-slate-900">
            <CardContent className="p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex-1 min-w-0">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      aria-label="Search interviews"
                      placeholder="Search interviews by candidate, vacancy or interviewer..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-10 border-2 border-[#000000]"
                      style={{
                        fontFamily:
                          "Inter, system-ui, -apple-system, sans-serif",
                        color: "#000000",
                        fontSize: "14px",
                      }}
                    />
                  </div>
                </div>
                <Select
                  value={selectedStatus}
                  onValueChange={setSelectedStatus}
                >
                  <SelectTrigger
                    aria-label="Filter interviews by status"
                    className="w-full sm:w-[180px] bg-white dark:bg-slate-950 border-2 border-[#000000]"
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                  >
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value="scheduled">Scheduled</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                    <SelectItem value="rescheduled">Rescheduled</SelectItem>
                    <SelectItem value="no_show">No Show</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          {/* Interviews Table */}
          <Card className="border-2 border-[#000000] shadow-lg rounded-[2rem] overflow-hidden bg-white dark:bg-slate-900">
            <CardHeader className="border-b bg-slate-50 dark:bg-slate-800 rounded-t-3xl">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <CardTitle
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "16px",
                      fontWeight: "bold",
                    }}
                  >
                    Interview Schedule
                  </CardTitle>
                  <p
                    style={{
                      fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                      color: "#000000",
                      fontSize: "14px",
                    }}
                    className="mt-1"
                  >
                    Coordinate and monitor all candidate interviews.
                  </p>
                </div>
                <span
                  style={{
                    fontFamily: "Inter, system-ui, -apple-system, sans-serif",
                    color: "#000000",
                    fontSize: "12px",
                    fontWeight: "bold",
                  }}
                  className="hidden sm:inline-flex gap-1 items-center shrink-0"
                >
                  <Calendar className="h-3.5 w-3.5" />
                  {filteredInterviews.length} interviews
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-2 sm:p-4">
              {isLoading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : filteredInterviews.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  No interviews found
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <Table className="w-full min-w-[780px] lg:min-w-0 table-fixed">
                    <TableHeader>
                      <TableRow>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          CANDIDATE
                        </TableHead>
                        <TableHead
                          className="w-[15%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          VACANCY
                        </TableHead>
                        <TableHead
                          className="w-[14%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          DATE & TIME
                        </TableHead>
                        <TableHead
                          className="w-[15%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          MODE & LOCATION
                        </TableHead>
                        <TableHead
                          className="w-[16%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          INTERVIEWER
                        </TableHead>
                        <TableHead
                          className="w-[13%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          STATUS
                        </TableHead>
                        <TableHead
                          className="w-[13%] px-2 py-3 text-center leading-tight"
                          style={{
                            fontFamily:
                              "Inter, system-ui, -apple-system, sans-serif",
                            color: "#000000",
                            fontSize: "13px",
                            fontWeight: "bold",
                          }}
                        >
                          ACTIONS
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedInterviews.map((interview) => (
                        <TableRow key={interview.interview_id}>
                          <TableCell className="w-[14%] px-2 py-3 text-center font-medium">
                            <p
                              className="w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                              title={interview.candidate_name}
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              {interview.candidate_name}
                            </p>
                          </TableCell>
                          <TableCell className="w-[15%] px-2 py-3 text-center">
                            <p
                              className="w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                              title={interview.vacancy_title}
                              style={{
                                fontFamily:
                                  "Inter, system-ui, -apple-system, sans-serif",
                                color: "#000000",
                                fontSize: "14px",
                              }}
                            >
                              {interview.vacancy_title}
                            </p>
                          </TableCell>
                          <TableCell className="w-[14%] px-2 py-3 text-center whitespace-nowrap">
                            <div className="flex flex-col items-center justify-center text-center">
                              <span
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "14px",
                                }}
                              >
                                {interview.start_time
                                  ? formatInstantInIST(
                                      interview.start_time,
                                      "MMM dd, yyyy",
                                      "N/A",
                                      { assumeNaiveIST: true },
                                    )
                                  : "N/A"}
                              </span>
                              <span
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "12px",
                                }}
                              >
                                {interview.start_time
                                  ? formatInstantInIST(
                                      interview.start_time,
                                      "hh:mm a",
                                      "",
                                      { assumeNaiveIST: true },
                                    )
                                  : ""}
                                {interview.end_time
                                  ? ` - ${formatInstantInIST(
                                      interview.end_time,
                                      "hh:mm a",
                                      "",
                                      { assumeNaiveIST: true },
                                    )}`
                                  : ""}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="w-[15%] px-2 py-3 text-center">
                            <div className="flex flex-col items-center justify-center text-center w-full min-w-0">
                              <span
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "12px",
                                }}
                                className="mb-0.5 capitalize"
                              >
                                {interview.mode}
                              </span>
                              <span
                                className="w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                                title={interview.location}
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "14px",
                                }}
                              >
                                {interview.location || "-"}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="w-[16%] px-2 py-3 text-center">
                            <div className="flex flex-col items-center justify-center text-center w-full min-w-0">
                              {interview.interviewer_name ? (
                                <span
                                  className="w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                                  title={interview.interviewer_name}
                                  style={{
                                    fontFamily:
                                      "Inter, system-ui, -apple-system, sans-serif",
                                    color: "#000000",
                                    fontSize: "14px",
                                  }}
                                >
                                  {interview.interviewer_name}
                                </span>
                              ) : interview.panel_members &&
                                interview.panel_members.length > 0 ? (
                                <span
                                  className="text-sm font-medium w-full min-w-0 break-words [overflow-wrap:anywhere] text-center line-clamp-2"
                                  title={interview.panel_members
                                    .map((id) => {
                                      const emp = allEmployees.find(
                                        (e) =>
                                          Number(e.id || e.user_id) ===
                                          Number(id),
                                      );
                                      return emp ? emp.name : `ID: ${id}`;
                                    })
                                    .join(", ")}
                                >
                                  {interview.panel_members
                                    .map((id) => {
                                      const emp = allEmployees.find(
                                        (e) =>
                                          Number(e.id || e.user_id) ===
                                          Number(id),
                                      );
                                      return emp ? emp.name : `ID: ${id}`;
                                    })
                                    .join(", ")}
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground italic">
                                  Not assigned
                                </span>
                              )}
                              <span
                                className="truncate max-w-full"
                                style={{
                                  fontFamily:
                                    "Inter, system-ui, -apple-system, sans-serif",
                                  color: "#000000",
                                  fontSize: "12px",
                                }}
                              >
                                {interview.round_type}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="w-[13%] px-2 py-3 text-center">
                            <div className="flex justify-center w-full min-w-0">
                              <Select
                                value={interview.status}
                                onValueChange={(value) =>
                                  handleUpdateInterviewStatus(
                                    interview.interview_id,
                                    value,
                                  )
                                }
                              >
                                <SelectTrigger
                                  style={{
                                    fontFamily:
                                      "Inter, system-ui, -apple-system, sans-serif",
                                    fontSize: "13px",
                                    fontWeight: "bold",
                                  }}
                                  className={cn(
                                    "w-full max-w-[120px] h-8 capitalize border-2 border-[#000000]",
                                    interview.status === "scheduled" &&
                                    "text-blue-600 bg-blue-50 border-blue-200",
                                    interview.status === "completed" &&
                                    "text-emerald-600 bg-emerald-50 border-emerald-200",
                                    interview.status === "cancelled" &&
                                    "text-red-600 bg-red-50 border-red-200",
                                    interview.status === "rescheduled" &&
                                    "text-amber-600 bg-amber-50 border-amber-200",
                                    interview.status === "no_show" &&
                                    "text-slate-600 bg-slate-50 border-slate-200",
                                  )}
                                >
                                  <SelectValue>
                                    {interview.status === "no_show"
                                      ? "No Show"
                                      : interview.status}
                                  </SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="scheduled">
                                    Scheduled
                                  </SelectItem>
                                  <SelectItem value="completed">
                                    Completed
                                  </SelectItem>
                                  <SelectItem value="cancelled">
                                    Cancelled
                                  </SelectItem>
                                  <SelectItem value="rescheduled">
                                    Rescheduled
                                  </SelectItem>
                                  <SelectItem value="no_show">
                                    No Show
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </TableCell>
                          <TableCell className="w-[13%] px-2 py-3 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-violet-600 hover:text-violet-700 hover:bg-violet-50"
                                onClick={async () => {
                                  try {
                                    setIsLoading(true);
                                    const freshInterview =
                                      await apiService.getInterview(
                                        interview.interview_id,
                                      );
                                    setSelectedInterview(freshInterview);
                                    await fetchFeedbackList(
                                      interview.interview_id,
                                    );
                                    setIsViewInterviewDialogOpen(true);
                                  } catch (error) {
                                    console.error(
                                      "Failed to fetch interview details:",
                                      error,
                                    );
                                    // Fallback to existing data if fetch fails
                                    setSelectedInterview(interview);
                                    fetchFeedbackList(interview.interview_id);
                                    setIsViewInterviewDialogOpen(true);
                                  } finally {
                                    setIsLoading(false);
                                  }
                                }}
                                title="View Details & Feedback"
                              >
                                <Eye className="h-5 w-5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                                onClick={() => {
                                  setSelectedInterview(interview);

                                  const panelMembers =
                                    interview.panel_members || [];
                                  let derivedName =
                                    interview.interviewer_name || "";

                                  if (!derivedName && panelMembers.length > 0) {
                                    derivedName = panelMembers
                                      .map((id) => {
                                        const emp = allEmployees.find(
                                          (e) =>
                                            Number(e.id || e.user_id) ===
                                            Number(id),
                                        );
                                        return emp ? emp.name : `ID: ${id}`;
                                      })
                                      .join(", ");
                                  }

                                  setInterviewFormData({
                                    candidate_id: String(
                                      interview.candidate_id,
                                    ),
                                    vacancy_id: String(interview.vacancy_id),
                                    start_time: interview.start_time
                                      ? toISTDateTimeLocalValue(
                                          interview.start_time,
                                          { assumeNaiveIST: true },
                                        )
                                      : "",
                                    end_time: interview.end_time
                                      ? toISTDateTimeLocalValue(
                                          interview.end_time,
                                          { assumeNaiveIST: true },
                                        )
                                      : "",
                                    mode: interview.mode,
                                    location: interview.location,
                                    round_type: interview.round_type,
                                    interviewer_name: derivedName,
                                    duration_minutes:
                                      interview.duration_minutes || 60,
                                    panel_members: panelMembers,
                                    status: interview.status,
                                    notes: interview.notes || "",
                                  });
                                  setIsInterviewDialogOpen(true);
                                }}
                                title="Edit Interview"
                              >
                                <Edit className="h-5 w-5" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:bg-red-50"
                                onClick={() =>
                                  handleDeleteInterview(interview.interview_id)
                                }
                                disabled={isDeleting === interview.interview_id}
                                title="Delete Interview"
                              >
                                {isDeleting === interview.interview_id ? (
                                  <Loader2 className="h-5 w-5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-5 w-5" />
                                )}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
            {filteredInterviews.length > 0 && (
              <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-800">
                <Pagination
                  currentPage={interviewPage}
                  totalPages={Math.ceil(
                    filteredInterviews.length / interviewRowsPerPage,
                  )}
                  totalItems={filteredInterviews.length}
                  itemsPerPage={interviewRowsPerPage}
                  onPageChange={setInterviewPage}
                  onItemsPerPageChange={setInterviewRowsPerPage}
                  showItemsPerPage={true}
                />
              </div>
            )}
          </Card>
        </TabsContent>
      </Tabs>

      {/* Create/Edit Vacancy Dialog */}
      <Dialog
        open={isVacancyDialogOpen}
        onOpenChange={(open) => {
          setIsVacancyDialogOpen(open);
          if (!open) {
            setVacancyFormErrors({});
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-4xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-950 shadow-2xl">
          <DialogHeader className="!border-b-2 !border-[#000000] shrink-0 p-5 sm:p-6 pr-14 min-w-0 bg-white dark:bg-slate-950">
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-11 w-11 rounded-2xl bg-blue-100 dark:bg-blue-900 flex items-center justify-center shadow-sm shrink-0">
                  <Briefcase className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-lg sm:text-xl font-bold tracking-tight break-words [overflow-wrap:anywhere]">
                    {selectedVacancy ? "Edit Vacancy" : "Create New Vacancy"}
                  </DialogTitle>
                  <DialogDescription className="text-xs sm:text-sm mt-1 break-words [overflow-wrap:anywhere]">
                    {selectedVacancy
                      ? "Polish the details for this role before publishing."
                      : "Craft a compelling job post with clear responsibilities and requirements."}
                  </DialogDescription>
                </div>
              </div>
            </div>
          </DialogHeader>

          <div className="p-5 sm:p-6 space-y-6 overflow-y-auto overflow-x-hidden flex-1 min-w-0">
            {/* Role Snapshot */}
            <div className="rounded-2xl border-2 border-[#000000] bg-slate-50/70 dark:bg-slate-900/40 p-4 sm:p-5 space-y-4 min-w-0">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-400">
                    Role Snapshot
                  </p>
                  <p className="text-[12px] text-slate-900 dark:text-slate-500">
                    Give this vacancy a clear title and connect it to the right
                    department.
                  </p>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 min-w-0">
                <div className="space-y-2 min-w-0">
                  <Label htmlFor="title">
                    Job Title <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="title"
                    value={vacancyFormData.title}
                    onChange={(e) =>
                      updateVacancyField("title", e.target.value)
                    }
                    placeholder="e.g., Senior Software Engineer"
                    className={cn(
                      "h-10 border-2 w-full",
                      vacancyFormErrors.title
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.title && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.title}
                    </p>
                  )}
                </div>
                <div className="space-y-2 min-w-0">
                  <Label htmlFor="department">
                    Department <span className="text-red-500">*</span>
                  </Label>
                  <Select
                    value={vacancyFormData.department}
                    onValueChange={(value) =>
                      updateVacancyField("department", value)
                    }
                    disabled={false}
                  >
                    <SelectTrigger
                      className={cn(
                        "h-10 border-2 w-full",
                        vacancyFormErrors.department
                          ? "border-red-500"
                          : "border-[#000000]",
                      )}
                    >
                      <SelectValue placeholder="Select department" />
                    </SelectTrigger>
                    <SelectContent>
                      {normalizeDepartmentNames(departments).map((dept) => (
                        <SelectItem key={dept} value={dept}>
                          {dept}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {vacancyFormErrors.department && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.department}
                    </p>
                  )}
                </div>

                <div className="space-y-2 min-w-0">
                  <Label htmlFor="location">
                    Location <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="location"
                    value={vacancyFormData.location}
                    onChange={(e) =>
                      updateVacancyField("location", e.target.value)
                    }
                    placeholder="e.g., Mumbai, India"
                    className={cn(
                      "h-10 border-2 w-full",
                      vacancyFormErrors.location
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.location && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.location}
                    </p>
                  )}
                </div>
                <div className="space-y-2 min-w-0">
                  <Label htmlFor="employment_type">
                    Employment Type <span className="text-red-500">*</span>
                  </Label>
                  <Select
                    value={vacancyFormData.employment_type}
                    onValueChange={(value) =>
                      setVacancyFormData({
                        ...vacancyFormData,
                        employment_type: value,
                      })
                    }
                  >
                    <SelectTrigger className="h-10 border-2 border-[#000000] w-full">
                      <SelectValue placeholder="Select type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="full-time">Full Time</SelectItem>
                      <SelectItem value="part-time">Part Time</SelectItem>
                      <SelectItem value="contract">Contract</SelectItem>
                      <SelectItem value="internship">Internship</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2 min-w-0">
                  <Label htmlFor="salary_range">
                    Salary Range <span className="text-red-500">*</span>
                  </Label>
                  <div className="relative w-full">
                    <IndianRupee className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                    <Input
                      id="salary_range"
                      value={vacancyFormData.salary_range}
                      onChange={(e) =>
                        updateVacancyField("salary_range", e.target.value)
                      }
                      placeholder="e.g., ₹5L - ₹10L"
                      className={cn(
                        "pl-9 h-10 border-2 w-full",
                        vacancyFormErrors.salary_range
                          ? "border-red-500"
                          : "border-[#000000]",
                      )}
                    />
                  </div>
                  {vacancyFormErrors.salary_range && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.salary_range}
                    </p>
                  )}
                </div>
                <div className="space-y-2 min-w-0">
                  <Label htmlFor="status">
                    Status <span className="text-red-500">*</span>{" "}
                  </Label>
                  <Select
                    value={vacancyFormData.status}
                    onValueChange={(value) =>
                      setVacancyFormData({ ...vacancyFormData, status: value })
                    }
                  >
                    <SelectTrigger className="h-10 border-2 border-[#000000] w-full">
                      <SelectValue placeholder="Select status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="closed">Closed</SelectItem>
                      <SelectItem value="on-hold">On Hold</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* Role Narrative */}
            <div className="rounded-2xl border-2 border-[#000000] bg-white/90 dark:bg-slate-950/70 p-4 sm:p-5 space-y-5 min-w-0 overflow-hidden">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-400">
                    Role Narrative
                  </p>
                  <p className="text-[12px] text-slate-900 dark:text-slate-500">
                    Use rich descriptions, responsibilities, and requirements to
                    attract the right talent.
                  </p>
                </div>
              </div>

              <div className="space-y-5 min-w-0">
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="description">
                      📝 Job Description <span className="text-red-500">*</span>
                    </Label>
                    {renderFormattingToolbar("description")}
                  </div>
                  <Textarea
                    id="description"
                    ref={descriptionRef}
                    value={vacancyFormData.description}
                    onChange={(e) =>
                      updateVacancyField("description", e.target.value)
                    }
                    placeholder="Describe the role, mission, and impact of this position..."
                    rows={4}
                    className={cn(
                      "border-2 w-full break-words [overflow-wrap:anywhere]",
                      vacancyFormErrors.description
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.description && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.description}
                    </p>
                  )}
                  {vacancyFormData.description && (
                    <div className="mt-2 min-w-0 max-w-full overflow-hidden">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Live Preview
                      </p>
                      <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 overflow-hidden text-sm">
                        {renderRichText(vacancyFormData.description)}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="responsibilities">
                      🔧 Responsibilities{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    {renderFormattingToolbar("responsibilities")}
                  </div>
                  <Textarea
                    id="responsibilities"
                    ref={responsibilitiesRef}
                    value={vacancyFormData.responsibilities}
                    onChange={(e) =>
                      updateVacancyField("responsibilities", e.target.value)
                    }
                    placeholder="Outline the day-to-day responsibilities..."
                    rows={4}
                    className={cn(
                      "border-2 w-full break-words [overflow-wrap:anywhere]",
                      vacancyFormErrors.responsibilities
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.responsibilities && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.responsibilities}
                    </p>
                  )}
                  {vacancyFormData.responsibilities && (
                    <div className="mt-2 min-w-0 max-w-full overflow-hidden">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Live Preview
                      </p>
                      <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 overflow-hidden text-sm">
                        {renderRichText(vacancyFormData.responsibilities)}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="requirements">
                      🎯 Requirements <span className="text-red-500">*</span>
                    </Label>
                    {renderFormattingToolbar("requirements")}
                  </div>
                  <Textarea
                    id="requirements"
                    ref={requirementsRef}
                    value={vacancyFormData.requirements}
                    onChange={(e) =>
                      updateVacancyField("requirements", e.target.value)
                    }
                    placeholder="List the required skills, qualifications, and experience..."
                    rows={4}
                    className={cn(
                      "border-2 w-full break-words [overflow-wrap:anywhere]",
                      vacancyFormErrors.requirements
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.requirements && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.requirements}
                    </p>
                  )}
                  {vacancyFormData.requirements && (
                    <div className="mt-2 min-w-0 max-w-full overflow-hidden">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Live Preview
                      </p>
                      <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 overflow-hidden text-sm">
                        {renderRichText(vacancyFormData.requirements)}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="nice_to_have_skills">
                      ✨ Nice-to-Have Skills{" "}
                      <span className="text-red-500">*</span>
                    </Label>
                    {renderFormattingToolbar("nice_to_have_skills")}
                  </div>
                  <Textarea
                    id="nice_to_have_skills"
                    ref={niceToHaveRef}
                    value={vacancyFormData.nice_to_have_skills}
                    onChange={(e) =>
                      updateVacancyField("nice_to_have_skills", e.target.value)
                    }
                    placeholder="Share any bonus skills or experience that would make candidates stand out..."
                    rows={3}
                    className={cn(
                      "border-2 w-full break-words [overflow-wrap:anywhere]",
                      vacancyFormErrors.nice_to_have_skills
                        ? "border-red-500"
                        : "border-[#000000]",
                    )}
                  />
                  {vacancyFormErrors.nice_to_have_skills && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">
                      {vacancyFormErrors.nice_to_have_skills}
                    </p>
                  )}
                  {vacancyFormData.nice_to_have_skills && (
                    <div className="mt-2 min-w-0 max-w-full overflow-hidden">
                      <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">
                        Live Preview
                      </p>
                      <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 break-words [overflow-wrap:anywhere] [word-break:break-word] min-w-0 overflow-hidden text-sm">
                        {renderRichText(vacancyFormData.nice_to_have_skills)}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 border-t-2 border-[#000000] p-4 sm:p-5 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 bg-slate-50/50 dark:bg-slate-900/50">
            <Button
              variant="outline"
              className="rounded-xl border-2 border-[#000000] font-semibold"
              onClick={() => {
                setIsVacancyDialogOpen(false);
                resetVacancyForm();
                setSelectedVacancy(null);
              }}
            >
              Cancel
            </Button>
            <Button
              className="rounded-xl font-semibold bg-blue-600 hover:bg-blue-700 text-white"
              onClick={
                selectedVacancy ? handleUpdateVacancy : handleCreateVacancy
              }
              disabled={isCreating || isUpdating}
            >
              {isCreating || isUpdating ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {selectedVacancy ? "Updating..." : "Creating..."}
                </>
              ) : selectedVacancy ? (
                "Update Vacancy"
              ) : (
                "Create Vacancy"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Vacancy Dialog */}
      <Dialog
        open={isViewVacancyDialogOpen}
        onOpenChange={setIsViewVacancyDialogOpen}
      >
        <DialogContent className="w-[95vw] max-w-3xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 shadow-2xl">
          <DialogHeader className="!border-b-2 !border-[#000000] shrink-0 p-5 sm:p-6 pr-14 min-w-0 bg-white dark:bg-slate-900">
            <DialogTitle className="text-xl font-bold tracking-tight break-words [overflow-wrap:anywhere] [word-break:break-word] text-slate-900 dark:text-slate-100 pr-2">
              {selectedVacancy?.title}
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere] [word-break:break-word] text-xs font-medium text-slate-600 dark:text-slate-400 mt-1">
              {selectedVacancy?.department} • {selectedVacancy?.location}
            </DialogDescription>
          </DialogHeader>

          {selectedVacancy && (
            <div className="p-5 sm:p-6 space-y-5 overflow-y-auto overflow-x-hidden flex-1 min-w-0 bg-white dark:bg-slate-900">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-xl border-2 border-[#000000] bg-slate-50/70 dark:bg-slate-900/50 min-w-0">
                <div className="min-w-0">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Employment Type
                  </Label>
                  <p className="text-sm font-medium capitalize break-words [overflow-wrap:anywhere] text-slate-800 dark:text-slate-200">
                    {(selectedVacancy.employment_type || "").replace("-", " ")}
                  </p>
                </div>
                <div className="min-w-0">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Status
                  </Label>
                  <div className="mt-0.5">
                    {getStatusBadge(selectedVacancy.status)}
                  </div>
                </div>
                {selectedVacancy.salary_range && (
                  <div className="min-w-0">
                    <Label className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                      Salary Range
                    </Label>
                    <p className="text-sm font-medium break-words [overflow-wrap:anywhere] text-slate-800 dark:text-slate-200">
                      {selectedVacancy.salary_range}
                    </p>
                  </div>
                )}
                <div className="min-w-0">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Candidates
                  </Label>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {selectedVacancy.candidates_count} applications
                  </p>
                </div>
              </div>

              <div className="space-y-1.5 min-w-0">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  📝 Job Description
                </Label>
                <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 min-w-0 overflow-hidden break-words [overflow-wrap:anywhere] [word-break:break-word] text-sm text-slate-800 dark:text-slate-200">
                  {renderRichText(selectedVacancy.description) || (
                    <p className="text-sm text-muted-foreground italic">
                      No description provided.
                    </p>
                  )}
                </div>
              </div>

              {selectedVacancy.responsibilities && (
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    🔧 Responsibilities
                  </Label>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 min-w-0 overflow-hidden break-words [overflow-wrap:anywhere] [word-break:break-word] text-sm text-slate-800 dark:text-slate-200">
                    {renderRichText(selectedVacancy.responsibilities)}
                  </div>
                </div>
              )}

              {selectedVacancy.requirements && (
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    🎯 Requirements
                  </Label>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 min-w-0 overflow-hidden break-words [overflow-wrap:anywhere] [word-break:break-word] text-sm text-slate-800 dark:text-slate-200">
                    {renderRichText(selectedVacancy.requirements)}
                  </div>
                </div>
              )}

              {selectedVacancy.nice_to_have_skills && (
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    ✨ Nice-to-Have Skills
                  </Label>
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-900/50 rounded-xl border border-slate-200 dark:border-slate-800 min-w-0 overflow-hidden break-words [overflow-wrap:anywhere] [word-break:break-word] text-sm text-slate-800 dark:text-slate-200">
                    {renderRichText(selectedVacancy.nice_to_have_skills)}
                  </div>
                </div>
              )}

              {/* Vacancy Interview History */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800 min-w-0">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
                  <Calendar className="h-3 w-3" />
                  Recent Interviews for this Role
                </Label>
                {vacancyInterviews.length > 0 ? (
                  <div className="space-y-2 min-w-0">
                    {vacancyInterviews.map((int) => (
                      <div
                        key={int.interview_id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs min-w-0 gap-3"
                      >
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-semibold break-words [overflow-wrap:anywhere]">
                            {int.candidate_name} • {int.round_type}
                          </span>
                          <span className="text-muted-foreground">
                            {formatInstantInIST(
                              int.start_time,
                              "MMM dd, yyyy",
                              "N/A",
                              { assumeNaiveIST: true },
                            )}{" "}
                            •{" "}
                            {formatInstantInIST(int.start_time, "hh:mm a", "", {
                              assumeNaiveIST: true,
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <Badge
                            variant="outline"
                            className={cn(
                              "capitalize text-[10px] py-1 border-opacity-50",
                              int.status === "scheduled" &&
                              "bg-blue-50 text-blue-700 border-blue-200",
                              int.status === "completed" &&
                              "bg-emerald-50 text-emerald-700 border-emerald-200",
                              int.status === "cancelled" &&
                              "bg-red-50 text-red-700 border-red-200",
                              int.status === "rescheduled" &&
                              "bg-amber-50 text-amber-700 border-amber-200",
                              int.status === "no_show" &&
                              "bg-slate-50 text-slate-700 border-slate-200",
                            )}
                          >
                            {int.status.replace("_", " ")}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    No interview records found for this vacancy.
                  </p>
                )}
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0 border-t-2 border-[#000000] p-4 flex sm:justify-end bg-slate-50/50 dark:bg-slate-900/50">
            <Button
              variant="outline"
              className="border-2 border-[#000000] font-semibold rounded-xl"
              onClick={() => setIsViewVacancyDialogOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Candidate Dialog */}
      <Dialog
        open={isViewCandidateDialogOpen}
        onOpenChange={setIsViewCandidateDialogOpen}
      >
        <DialogContent className="w-[95vw] max-w-3xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 shadow-2xl">
          <DialogHeader className="!border-b-2 !border-[#000000] shrink-0 p-5 sm:p-6 pr-14 min-w-0 bg-white dark:bg-slate-900">
            <DialogTitle className="text-xl font-bold tracking-tight break-words [overflow-wrap:anywhere] [word-break:break-word] text-slate-900 dark:text-slate-100 pr-2">
              Candidate Profile: {selectedCandidate?.name}
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere] [word-break:break-word] text-xs font-medium text-slate-600 dark:text-slate-400 mt-1">
              {selectedCandidate?.email}
            </DialogDescription>
          </DialogHeader>
          {selectedCandidate && (
            <div className="p-5 sm:p-6 space-y-6 overflow-y-auto overflow-x-hidden flex-1 min-w-0 bg-white dark:bg-slate-900">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 min-w-0">
                <div className="space-y-3 min-w-0">
                  <h4 className="text-sm font-semibold flex items-center gap-2">
                    <Briefcase className="h-5 w-5 text-blue-500 shrink-0" />
                    Applied Position
                  </h4>
                  <div className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200 dark:border-slate-800 min-w-0 overflow-hidden">
                    <p className="text-sm font-medium break-words [overflow-wrap:anywhere]">
                      {selectedCandidate.vacancy_title || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1 break-words [overflow-wrap:anywhere]">
                      {selectedCandidate.vacancy_department || "-"}
                    </p>
                    <p className="text-xs text-muted-foreground mt-3">
                      Applied on{" "}
                      {selectedCandidate.applied_at
                        ? formatInstantInIST(
                            selectedCandidate.applied_at,
                            "MMM dd, yyyy",
                            "N/A",
                          )
                        : "N/A"}
                    </p>
                  </div>
                </div>

                <div className="space-y-3 min-w-0">
                  <h4 className="text-sm font-semibold flex items-center gap-2">
                    <MapPin className="h-5 w-5 text-orange-500 shrink-0" />
                    Contact Information
                  </h4>
                  <div className="bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 min-w-0 overflow-hidden">
                    {selectedCandidate.phone && (
                      <div className="flex items-center gap-2 text-xs min-w-0">
                        <span className="text-muted-foreground shrink-0">
                          Phone:
                        </span>
                        <span className="break-words [overflow-wrap:anywhere]">
                          {selectedCandidate.phone}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {selectedCandidate.status === "interview" &&
                selectedCandidate.interview_date && (
                  <div className="bg-blue-50/50 dark:bg-blue-900/20 p-4 rounded-xl border border-blue-100 dark:border-blue-800/50 space-y-3 min-w-0">
                    <h4 className="text-sm font-semibold flex items-center gap-2 text-blue-700 dark:text-blue-400">
                      <Calendar className="h-5 w-5 shrink-0" />
                      Scheduled Interview
                    </h4>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs min-w-0">
                      <div className="min-w-0">
                        <span className="text-muted-foreground block mb-1">
                          Date
                        </span>
                        <span className="font-medium">
                          {selectedCandidate.interview_date
                            ? formatCalendarYMD(
                                selectedCandidate.interview_date,
                                "MMM dd, yyyy",
                                "N/A",
                              )
                            : "N/A"}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-muted-foreground block mb-1">
                          Time
                        </span>
                        <span className="font-medium">
                          {selectedCandidate.interview_time || "-"}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-muted-foreground block mb-1">
                          Mode
                        </span>
                        <Badge
                          variant="secondary"
                          className="capitalize text-[10px] py-0"
                        >
                          {selectedCandidate.interview_mode || "-"}
                        </Badge>
                      </div>
                      <div className="min-w-0">
                        <span className="text-muted-foreground block mb-1">
                          Interviewer
                        </span>
                        <span className="font-medium text-blue-600 dark:text-blue-400 break-words [overflow-wrap:anywhere]">
                          {selectedCandidate.interviewer_name || "-"}
                        </span>
                      </div>
                    </div>
                    {selectedCandidate.location_or_link && (
                      <div className="pt-2 border-t border-blue-100 dark:border-blue-800/50 min-w-0">
                        <span className="text-muted-foreground text-xs block mb-1">
                          Location / Join Link
                        </span>
                        <p className="text-xs break-all text-blue-600 underline">
                          {selectedCandidate.location_or_link.startsWith(
                            "http",
                          ) ? (
                            <a
                              href={selectedCandidate.location_or_link}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {selectedCandidate.location_or_link}
                            </a>
                          ) : (
                            selectedCandidate.location_or_link
                          )}
                        </p>
                      </div>
                    )}
                  </div>
                )}

              {selectedCandidate.cover_letter && (
                <div className="space-y-2 min-w-0">
                  <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Cover Letter
                  </Label>
                  <p className="text-sm bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border border-slate-200 dark:border-slate-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word]">
                    {selectedCandidate.cover_letter}
                  </p>
                </div>
              )}

              <div className="space-y-3 min-w-0">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Resume
                </Label>
                <div className="flex flex-wrap gap-2 min-w-0">
                  {selectedCandidate.resume_url && (
                    <Button
                      variant="outline"
                      className="h-9 px-4 rounded-lg bg-blue-50/50 dark:bg-blue-900/10 border-blue-200 dark:border-blue-800/50 text-blue-700 dark:text-blue-400 hover:bg-blue-100"
                      onClick={async () => {
                        try {
                          // Fetch via authenticated API endpoint so auth headers are included
                          const blob = await apiService.downloadCandidateResume(
                            selectedCandidate.candidate_id,
                          );
                          const objectUrl = URL.createObjectURL(blob);
                          const win = window.open(objectUrl, "_blank");
                          // Revoke the object URL after a delay to free memory
                          setTimeout(
                            () => URL.revokeObjectURL(objectUrl),
                            30000,
                          );
                          if (!win) {
                            toast({
                              title: "Error",
                              description:
                                "Popup blocked. Please allow popups for this site.",
                              variant: "destructive",
                            });
                          }
                        } catch (err: any) {
                          // Fallback: try direct URL if blob download fails
                          const directUrl =
                            selectedCandidate.resume_url.startsWith("http")
                              ? selectedCandidate.resume_url
                              : `${API_BASE_URL}${selectedCandidate.resume_url.startsWith("/") ? "" : "/"}${selectedCandidate.resume_url}`;
                          const win = window.open(directUrl, "_blank");
                          if (!win) {
                            toast({
                              title: "Error",
                              description:
                                "Could not open resume. Please allow popups for this site.",
                              variant: "destructive",
                            });
                          }
                        }
                      }}
                    >
                      <FileText className="mr-2 h-4 w-4" />
                      View Uploaded Resume
                      <ExternalLink className="ml-2 h-3 w-3" />
                    </Button>
                  )}
                  {selectedCandidate.resume_external_url && (
                    <Button
                      variant="outline"
                      className="h-9 px-4 rounded-lg bg-indigo-50/50 dark:bg-indigo-900/10 border-indigo-200 dark:border-indigo-800/50 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-100"
                      onClick={() =>
                        window.open(
                          selectedCandidate.resume_external_url,
                          "_blank",
                        )
                      }
                    >
                      <ExternalLink className="mr-2 h-4 w-4" />
                      View Portfolio/External Resume
                    </Button>
                  )}
                  {!selectedCandidate.resume_url &&
                    !selectedCandidate.resume_external_url && (
                      <p className="text-xs text-muted-foreground italic">
                        No resume provided
                      </p>
                    )}
                </div>
              </div>

              {/* Candidate Interview History */}
              <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800 min-w-0">
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
                  <Calendar className="h-3 w-3" />
                  Interview History
                </Label>
                {candidateInterviews.length > 0 ? (
                  <div className="space-y-2 min-w-0">
                    {candidateInterviews.map((int) => (
                      <div
                        key={int.interview_id}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between text-xs min-w-0 gap-3"
                      >
                        <div className="flex flex-col gap-1 min-w-0">
                          <span className="font-semibold break-words [overflow-wrap:anywhere]">
                            {int.round_type}
                          </span>
                          <span className="text-muted-foreground">
                            {formatInstantInIST(
                              int.start_time,
                              "MMM dd, yyyy",
                              "N/A",
                              { assumeNaiveIST: true },
                            )}{" "}
                            •{" "}
                            {formatInstantInIST(int.start_time, "hh:mm a", "", {
                              assumeNaiveIST: true,
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right flex flex-col gap-1 min-w-0">
                            <span className="text-muted-foreground">
                              Interviewer
                            </span>
                            <span className="font-medium break-words [overflow-wrap:anywhere]">
                              {int.interviewer_name || "-"}
                            </span>
                          </div>
                          <Badge
                            variant="outline"
                            className={cn(
                              "capitalize text-[10px] py-1 border-opacity-50",
                              int.status === "scheduled" &&
                              "bg-blue-50 text-blue-700 border-blue-200",
                              int.status === "completed" &&
                              "bg-emerald-50 text-emerald-700 border-emerald-200",
                              int.status === "cancelled" &&
                              "bg-red-50 text-red-700 border-red-200",
                              int.status === "rescheduled" &&
                              "bg-amber-50 text-amber-700 border-amber-200",
                              int.status === "no_show" &&
                              "bg-slate-50 text-slate-700 border-slate-200",
                            )}
                          >
                            {int.status.replace("_", " ")}
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    No interview history found for this candidate.
                  </p>
                )}
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0 border-t-2 border-[#000000] p-4 flex sm:justify-end bg-slate-50/50 dark:bg-slate-900/50">
            <Button
              variant="outline"
              className="border-2 border-[#000000] font-semibold rounded-xl"
              onClick={() => setIsViewCandidateDialogOpen(false)}
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create/Edit Candidate Dialog */}
      <Dialog
        open={isCandidateDialogOpen}
        onOpenChange={(open) => {
          setIsCandidateDialogOpen(open);
          if (!open) {
            setSelectedCandidate(null);
            resetCandidateForm();
          }
        }}
      >
        <DialogContent className="w-[95vw] max-w-3xl max-h-[90vh] flex flex-col p-0 overflow-hidden rounded-2xl border-2 border-[#000000] bg-white dark:bg-slate-900 shadow-2xl">
          <DialogHeader className="!border-b-2 !border-[#000000] shrink-0 p-5 sm:p-6 pr-14 min-w-0 bg-white dark:bg-slate-900">
            <DialogTitle className="text-xl font-bold tracking-tight break-words [overflow-wrap:anywhere] [word-break:break-word] text-slate-900 dark:text-slate-100 pr-2">
              {selectedCandidate ? "Edit Candidate" : "Add New Candidate"}
            </DialogTitle>
            <DialogDescription className="break-words [overflow-wrap:anywhere] [word-break:break-word] text-xs font-medium text-slate-600 dark:text-slate-400 mt-1">
              {selectedCandidate
                ? "Update candidate information."
                : "Enter candidate information and link them to a vacancy."}
            </DialogDescription>
          </DialogHeader>
          <div className="p-5 sm:p-6 space-y-6 overflow-y-auto overflow-x-hidden flex-1 min-w-0 bg-white dark:bg-slate-900">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_first_name">
                  First Name <span className="text-red-500">*</span>{" "}
                </Label>
                <Input
                  id="c_first_name"
                  value={candidateFormData.first_name}
                  onChange={(e) =>
                    setCandidateFormData({
                      ...candidateFormData,
                      first_name: e.target.value,
                    })
                  }
                  placeholder="John"
                  className="border-2 border-[#000000] w-full"
                />
              </div>
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_last_name">
                  Last Name <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="c_last_name"
                  value={candidateFormData.last_name}
                  onChange={(e) =>
                    setCandidateFormData({
                      ...candidateFormData,
                      last_name: e.target.value,
                    })
                  }
                  placeholder="Doe"
                  className="border-2 border-[#000000] w-full"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_email">
                  Email <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="c_email"
                  type="email"
                  value={candidateFormData.email}
                  onChange={(e) =>
                    setCandidateFormData({
                      ...candidateFormData,
                      email: e.target.value,
                    })
                  }
                  placeholder="example@gmail.com"
                  className="border-2 border-[#000000] w-full"
                />
                <p className="text-[10px] text-muted-foreground italic">
                  Must be a @gmail.com address
                </p>
              </div>
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_phone">
                  Phone Number <span className="text-red-500">*</span>
                </Label>
                <Input
                  id="c_phone"
                  value={candidateFormData.phone}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, "").slice(0, 10);
                    setCandidateFormData({ ...candidateFormData, phone: val });
                  }}
                  placeholder="10-digit number (starts with 6, 7, 8, or 9)"
                  maxLength={10}
                  className="border-2 border-[#000000] w-full"
                />
                <p className="text-[10px] text-muted-foreground italic">
                  Starts with 6, 7, 8, or 9
                </p>
              </div>
            </div>
            <div className="space-y-2 min-w-0">
              <Label htmlFor="c_vacancy">
                Vacancy <span className="text-red-500">*</span>
              </Label>
              <Select
                value={candidateFormData.vacancy_id}
                onValueChange={(value) =>
                  setCandidateFormData({
                    ...candidateFormData,
                    vacancy_id: value,
                  })
                }
              >
                <SelectTrigger className="border-2 border-[#000000] w-full">
                  <SelectValue placeholder="Select a job opening" />
                </SelectTrigger>
                <SelectContent>
                  {(() => {
                    const selectableVacancies = vacancies.filter(
                      (v) =>
                        v &&
                        v.vacancy_id !== null &&
                        v.vacancy_id !== undefined &&
                        String(v.vacancy_id).trim() !== "" &&
                        (v.status === "open" ||
                          (selectedCandidate &&
                            Number(v.vacancy_id) ===
                            Number(selectedCandidate.vacancy_id))),
                    );
                    if (selectableVacancies.length === 0) {
                      return (
                        <SelectItem value="none" disabled>
                          No vacancies available
                        </SelectItem>
                      );
                    }
                    return selectableVacancies.map((v) => {
                      const val = String(v.vacancy_id).trim();
                      return (
                        <SelectItem key={val} value={val}>
                          {v.title} ({v.department}){" "}
                          {v.status !== "open" && ` - ${v.status}`}
                        </SelectItem>
                      );
                    });
                  })()}
                </SelectContent>
              </Select>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-4 min-w-0">
              <h4 className="text-sm font-semibold">Resume Submission</h4>
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_resume_file">Upload Resume (PDF/DOCX)</Label>
                <div className="relative flex items-center justify-Left w-full h-[42px] border-2 border-[#000000] rounded-xl px-3">
                  <Input
                    id="c_resume_file"
                    type="file"
                    accept=".pdf,.doc,.docx"
                    onChange={(e) =>
                      setCandidateResumeFile(e.target.files?.[0] || null)
                    }
                    className="hidden"
                  />

                  <label
                    htmlFor="c_resume_file"
                    className="cursor-pointer border border-gray-400 bg-gray-100 rounded px-3 py-1 text-sm"
                  >
                    Choose File
                  </label>

                  <span className="absolute right-3 text-sm text-gray-600 truncate max-w-[40%]">
                    {candidateResumeFile?.name || "No file chosen"}
                  </span>
                </div>
              </div>
              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-slate-200 dark:border-slate-800" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-white dark:bg-slate-900 px-2 text-muted-foreground">
                    Or provide link
                  </span>
                </div>
              </div>
              <div className="space-y-2 min-w-0">
                <Label htmlFor="c_resume_url">
                  External Resume/Google Drive Link
                </Label>
                <Input
                  id="c_resume_url"
                  value={candidateFormData.resume_external_url}
                  onChange={(e) =>
                    setCandidateFormData({
                      ...candidateFormData,
                      resume_external_url: e.target.value,
                    })
                  }
                  placeholder="https://drive.google.com/..."
                  className="border-2 border-[#000000] w-full"
                />
              </div>
            </div>
          </div>
          <DialogFooter className="shrink-0 border-t-2 border-[#000000] p-4 flex sm:justify-end bg-slate-50/50 dark:bg-slate-900/50 gap-3">
            <Button
              variant="outline"
              className="rounded-xl border-2 border-[#000000] font-semibold"
              onClick={() => setIsCandidateDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="rounded-xl font-semibold bg-blue-600 hover:bg-blue-700 text-white"
              onClick={
                selectedCandidate
                  ? handleUpdateCandidate
                  : handleCreateCandidate
              }
              disabled={isCreating || isUpdating}
            >
              {(isCreating || isUpdating) && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {selectedCandidate ? "Update Candidate" : "Save Candidate"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Shortlist Dialog - Center with Scroll and Slider */}
      <Dialog
        open={isShortlistDialogOpen}
        onOpenChange={setIsShortlistDialogOpen}
      >
        <DialogContent className="max-w-md p-0 overflow-hidden rounded-2xl sm:rounded-3xl border-2 border-[#000000] shadow-2xl">
          <DialogHeader className="p-6 border-b bg-slate-50 dark:bg-slate-900/50">
            <DialogTitle className="text-xl font-bold flex items-center gap-2">
              <Calendar className="h-5 w-5 text-blue-600" />
              Schedule Interview
            </DialogTitle>
            <DialogDescription>
              Schedule an interview for {selectedCandidate?.name}.
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[60vh]">
            <div className="p-6 space-y-6">
              <div className="space-y-2">
                <Label htmlFor="int_date" className="text-sm font-semibold">
                  Interview Date *
                </Label>
                <Input
                  id="int_date"
                  type="date"
                  className="rounded-xl border-2 border-[#000000]"
                  value={shortlistFormData.interview_date}
                  onChange={(e) =>
                    setShortlistFormData({
                      ...shortlistFormData,
                      interview_date: e.target.value,
                    })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="int_time" className="text-sm font-semibold">
                  Interview Time
                </Label>
                <Input
                  id="int_time"
                  type="time"
                  className="rounded-xl border-2 border-[#000000]"
                  value={shortlistFormData.interview_time}
                  onChange={(e) =>
                    setShortlistFormData({
                      ...shortlistFormData,
                      interview_time: e.target.value,
                    })
                  }
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="int_mode" className="text-sm font-semibold">
                    Interview Mode *
                  </Label>
                  <Select
                    value={shortlistFormData.interview_mode}
                    onValueChange={(value) =>
                      setShortlistFormData({
                        ...shortlistFormData,
                        interview_mode: value,
                      })
                    }
                  >
                    <SelectTrigger className="rounded-xl border-2 border-[#000000]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="remote">Remote (Online)</SelectItem>
                      <SelectItem value="onsite">On-site (Office)</SelectItem>
                      <SelectItem value="phone">Phone Call</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="int_round" className="text-sm font-semibold">
                    Round Type *
                  </Label>
                  <Input
                    id="int_round"
                    value={shortlistFormData.round_type}
                    onChange={(e) =>
                      setShortlistFormData({
                        ...shortlistFormData,
                        round_type: e.target.value,
                      })
                    }
                    placeholder="e.g. Technical, HR"
                    className="rounded-xl border-2 border-[#000000]"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="int_location" className="text-sm font-semibold">
                  Meeting Link / Location
                </Label>
                <Input
                  id="int_location"
                  value={shortlistFormData.location_or_link}
                  onChange={(e) =>
                    setShortlistFormData({
                      ...shortlistFormData,
                      location_or_link: e.target.value,
                    })
                  }
                  placeholder="Zoom link or Office Address"
                  className="rounded-xl border-2 border-[#000000]"
                />
              </div>
              <div className="space-y-4 pt-2">
                <Label className="text-sm font-bold flex items-center justify-between">
                  Select Interviewers *
                  <span className="text-xs text-blue-600 font-bold">
                    {shortlistFormData.panel_members.length} Selected
                  </span>
                </Label>
                <div className="grid grid-cols-1 gap-2 p-1 max-h-[200px] overflow-y-auto custom-scrollbar">
                  {allEmployees.length > 0 ? (
                    allEmployees.map((emp) => {
                      const empId = emp.id || emp.user_id;
                      const isSelected =
                        shortlistFormData.panel_members.includes(Number(empId));
                      return (
                        <div
                          key={empId || emp.name}
                          onClick={() => {
                            const id = Number(empId);
                            const newMembers = isSelected
                              ? shortlistFormData.panel_members.filter(
                                (m) => m !== id,
                              )
                              : [...shortlistFormData.panel_members, id];
                            setShortlistFormData({
                              ...shortlistFormData,
                              panel_members: newMembers,
                            });
                          }}
                          className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-all border ${isSelected
                            ? "bg-blue-50 border-blue-200 dark:bg-blue-900/20 dark:border-blue-800 shadow-sm"
                            : "hover:bg-slate-50 border-slate-100 dark:hover:bg-slate-800/50 dark:border-slate-800"
                            }`}
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => { }} // Handled by div onClick
                            className="pointer-events-none rounded-md"
                          />
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-xs text-slate-700 dark:text-slate-200 truncate">
                              {emp.name}
                            </span>
                            <span className="text-[9px] text-muted-foreground truncate">
                              {emp.department} • {emp.designation}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="p-8 text-center text-xs text-muted-foreground italic">
                      No employees found
                    </div>
                  )}
                </div>
              </div>
            </div>
          </ScrollArea>
          <DialogFooter className="p-6 border-t bg-slate-50 dark:bg-slate-900/50 gap-3">
            <Button
              variant="outline"
              className="flex-1 rounded-xl"
              onClick={() => setIsShortlistDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="flex-1 rounded-xl bg-blue-600 hover:bg-blue-700"
              onClick={handleShortlistCandidate}
              disabled={isUpdating}
            >
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Schedule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Update Resume Dialog */}
      <Dialog
        open={isUpdateResumeDialogOpen}
        onOpenChange={setIsUpdateResumeDialogOpen}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Update Resume</DialogTitle>
            <DialogDescription>
              Update the resume or portfolio link for {selectedCandidate?.name}.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="up_resume_file">Upload New Resume (File)</Label>
              <Input
                id="up_resume_file"
                type="file"
                accept=".pdf,.doc,.docx"
                onChange={(e) => setNewResumeFile(e.target.files?.[0] || null)}
                className="border-2 border-[#000000]"
              />
            </div>
            <div className="relative my-2">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center text-xs uppercase">
                <span className="bg-white px-2 text-muted-foreground">Or</span>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="up_resume_url">Update External Link</Label>
              <Input
                id="up_resume_url"
                value={resumeUpdateData.resume_external_url}
                onChange={(e) =>
                  setResumeUpdateData({
                    ...resumeUpdateData,
                    resume_external_url: e.target.value,
                  })
                }
                placeholder="https://drive.google.com/..."
                className="border-2 border-[#000000]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsUpdateResumeDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button onClick={handleUpdateResume} disabled={isUpdating}>
              {isUpdating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Update Resume
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Schedule/Edit Interview Dialog - Center with Scroll and Slider */}
      <Dialog
        open={isInterviewDialogOpen}
        onOpenChange={setIsInterviewDialogOpen}
      >
        <DialogContent className="max-w-md p-0 overflow-hidden rounded-2xl sm:rounded-3xl border-2 border-[#000000] shadow-2xl">
          <DialogHeader className="p-6 border-b bg-slate-50 dark:bg-slate-900/50">
            <DialogTitle className="text-xl font-bold flex items-center gap-2">
              <Calendar className="h-5 w-5 text-violet-600" />
              {selectedInterview ? "Edit Interview" : "Schedule Interview"}
            </DialogTitle>
            <DialogDescription>
              {selectedInterview
                ? "Update the details for this interview."
                : "Schedule a new interview for a candidate."}
            </DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[65vh]">
            <div className="p-6 space-y-6">
              <div className="space-y-2">
                <Label htmlFor="i_candidate" className="text-sm font-semibold">
                  Candidate <span className="text-red-500">*</span>{" "}
                </Label>
                <Select
                  value={interviewFormData.candidate_id}
                  onValueChange={(value) => {
                    const candidate = candidates.find(
                      (c) => String(c.candidate_id) === value,
                    );
                    setInterviewFormData({
                      ...interviewFormData,
                      candidate_id: value,
                      vacancy_id: candidate ? String(candidate.vacancy_id) : "",
                    });
                  }}
                  disabled={!!selectedInterview}
                >
                  <SelectTrigger className="rounded-xl border-2 border-[#000000]">
                    <SelectValue placeholder="Select candidate" />
                  </SelectTrigger>
                  <SelectContent>
                    {(() => {
                      const validCandidates = candidates.filter(
                        (c) =>
                          c &&
                          c.candidate_id !== null &&
                          c.candidate_id !== undefined &&
                          String(c.candidate_id).trim() !== "",
                      );
                      if (validCandidates.length === 0) {
                        return (
                          <SelectItem value="none" disabled>
                            No candidates found
                          </SelectItem>
                        );
                      }
                      return validCandidates.map((c) => {
                        const val = String(c.candidate_id).trim();
                        return (
                          <SelectItem key={val} value={val}>
                            {c.name} ({c.vacancy_title || "No Vacancy"})
                          </SelectItem>
                        );
                      });
                    })()}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 gap-4">
                <div className="space-y-2">
                  <Label
                    htmlFor="i_start_time"
                    className="text-sm font-semibold"
                  >
                    Start Time <span className="text-red-500">*</span>{" "}
                  </Label>
                  <Input
                    id="i_start_time"
                    type="datetime-local"
                    className="rounded-xl border-2 border-[#000000]"
                    value={interviewFormData.start_time}
                    onChange={(e) => {
                      const newStartTime = e.target.value;
                      let newEndTime = interviewFormData.end_time;
                      if (newStartTime && interviewFormData.duration_minutes) {
                        const computedEnd = addMinutesISTDateTimeLocal(
                          newStartTime,
                          interviewFormData.duration_minutes,
                        );
                        if (computedEnd) {
                          newEndTime = computedEnd;
                        }
                      } else if (!newStartTime) {
                        newEndTime = "";
                      }
                      setInterviewFormData({
                        ...interviewFormData,
                        start_time: newStartTime,
                        end_time: newEndTime,
                      });
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="i_end_time" className="text-sm font-semibold">
                    End Time <span className="text-red-500">*</span>{" "}
                  </Label>
                  <Input
                    id="i_end_time"
                    type="datetime-local"
                    className="rounded-xl border-2 border-[#000000]"
                    value={interviewFormData.end_time}
                    onChange={(e) => {
                      const newEndTime = e.target.value;
                      let newDuration = interviewFormData.duration_minutes;
                      if (interviewFormData.start_time && newEndTime) {
                        const diffMins = getDiffMinutesIST(
                          interviewFormData.start_time,
                          newEndTime,
                        );
                        if (diffMins !== null && diffMins > 0) {
                          newDuration = diffMins;
                        }
                      } else if (!newEndTime) {
                        // Maybe reset duration to default or keep as is?
                        // If end_time is cleared, we don't have enough info to calc duration, but we can leave it.
                      }
                      setInterviewFormData({
                        ...interviewFormData,
                        end_time: newEndTime,
                        duration_minutes: newDuration,
                      });
                    }}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="i_mode" className="text-sm font-semibold">
                    Mode <span className="text-red-500">*</span>{" "}
                  </Label>
                  <Select
                    value={interviewFormData.mode}
                    onValueChange={(value: any) =>
                      setInterviewFormData({
                        ...interviewFormData,
                        mode: value,
                      })
                    }
                  >
                    <SelectTrigger className="rounded-xl border-2 border-[#000000]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="remote">Remote</SelectItem>
                      <SelectItem value="onsite">On-site</SelectItem>
                      <SelectItem value="phone">Phone Call</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="i_status" className="text-sm font-semibold">
                    Status
                  </Label>
                  <Select
                    value={interviewFormData.status}
                    onValueChange={(value: any) =>
                      setInterviewFormData({
                        ...interviewFormData,
                        status: value,
                      })
                    }
                  >
                    <SelectTrigger
                      className={cn(
                        "capitalize font-medium rounded-xl border-2 border-[#000000]",
                        interviewFormData.status === "scheduled" &&
                        "text-blue-600 bg-blue-50 border-blue-200",
                        interviewFormData.status === "completed" &&
                        "text-emerald-600 bg-emerald-50 border-emerald-200",
                        interviewFormData.status === "cancelled" &&
                        "text-red-600 bg-red-50 border-red-200",
                        interviewFormData.status === "rescheduled" &&
                        "text-amber-600 bg-amber-50 border-amber-200",
                        interviewFormData.status === "no_show" &&
                        "text-slate-600 bg-slate-50 border-slate-200",
                      )}
                    >
                      <SelectValue>
                        {interviewFormData.status === "no_show"
                          ? "No Show"
                          : interviewFormData.status}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="scheduled">Scheduled</SelectItem>
                      <SelectItem value="completed">Completed</SelectItem>
                      <SelectItem value="cancelled">Cancelled</SelectItem>
                      <SelectItem value="rescheduled">Rescheduled</SelectItem>
                      <SelectItem value="no_show">No Show</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="i_location" className="text-sm font-semibold">
                  Location / Meeting Link
                </Label>
                <Input
                  id="i_location"
                  value={interviewFormData.location}
                  onChange={(e) =>
                    setInterviewFormData({
                      ...interviewFormData,
                      location: e.target.value,
                    })
                  }
                  placeholder="Zoom link or Office Address"
                  className="rounded-xl border-2 border-[#000000]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="i_round" className="text-sm font-semibold">
                  Round Type <span className="text-red-500">*</span>{" "}
                </Label>
                <Input
                  id="i_round"
                  value={interviewFormData.round_type}
                  onChange={(e) =>
                    setInterviewFormData({
                      ...interviewFormData,
                      round_type: e.target.value,
                    })
                  }
                  placeholder="e.g. Technical, HR"
                  className="rounded-xl border-2 border-[#000000]"
                />
              </div>
              <div className="space-y-4 pt-2">
                <Label className="text-sm font-bold flex items-center gap-1">
                  Select Interviewers
                  <span className="text-red-500 text-sm font-bold">*</span>
                  <span className="text-xs text-violet-600 font-bold ml-auto">
                    {interviewFormData.panel_members.length} Selected
                  </span>
                </Label>
                <div className="grid grid-cols-1 gap-2 p-1 max-h-[200px] overflow-y-auto custom-scrollbar">
                  {allEmployees.length > 0 ? (
                    allEmployees.map((emp) => {
                      const empId = Number(emp.id || emp.user_id);
                      const isSelected =
                        interviewFormData.panel_members.includes(empId);
                      return (
                        <div
                          key={empId}
                          onClick={() => {
                            const newMembers = isSelected
                              ? interviewFormData.panel_members.filter(
                                (m) => m !== empId,
                              )
                              : [...interviewFormData.panel_members, empId];

                            const names = newMembers.map((id) => {
                              const e = allEmployees.find(
                                (empObj) =>
                                  Number(empObj.id || empObj.user_id) === id,
                              );
                              return e ? e.name : `ID: ${id}`;
                            });

                            setInterviewFormData({
                              ...interviewFormData,
                              panel_members: newMembers,
                              interviewer_name: names.join(", "),
                            });
                          }}
                          className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-all border ${isSelected
                            ? "bg-violet-50 border-violet-200 dark:bg-violet-900/20 dark:border-violet-800 shadow-sm"
                            : "hover:bg-slate-50 border-slate-100 dark:hover:bg-slate-800/50 dark:border-slate-800"
                            }`}
                        >
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={() => { }} // Handled by div onClick
                            className="pointer-events-none rounded-md"
                          />
                          <div className="flex flex-col min-w-0">
                            <span className="font-semibold text-xs text-slate-700 dark:text-slate-200 truncate">
                              {emp.name}
                            </span>
                            <span className="text-[9px] text-muted-foreground truncate">
                              {emp.department} • {emp.designation}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="p-8 text-center text-xs text-muted-foreground italic">
                      No employees found
                    </div>
                  )}
                </div>
              </div>
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="i_duration" className="text-sm font-semibold">
                    Duration
                  </Label>
                  <span className="text-xs font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">
                    {interviewFormData.duration_minutes} Minutes
                  </span>
                </div>
                <div className="w-full overflow-hidden">
                  <Slider
                    id="i_duration"
                    min={15}
                    max={240}
                    step={15}
                    value={[interviewFormData.duration_minutes]}
                    onValueChange={(vals) => {
                      const newDuration = vals[0];
                      let newEndTime = interviewFormData.end_time;
                      if (interviewFormData.start_time) {
                        const computedEnd = addMinutesISTDateTimeLocal(
                          interviewFormData.start_time,
                          newDuration,
                        );
                        if (computedEnd) {
                          newEndTime = computedEnd;
                        }
                      }
                      setInterviewFormData({
                        ...interviewFormData,
                        duration_minutes: newDuration,
                        end_time: newEndTime,
                      });
                    }}
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground mt-1 px-2.5">
                    <span>15m</span>
                    <span>1h</span>
                    <span>2h</span>
                    <span>3h</span>
                    <span>4h</span>
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="i_notes" className="text-sm font-semibold">
                  Additional Notes
                </Label>
                <Textarea
                  id="i_notes"
                  value={interviewFormData.notes}
                  onChange={(e) =>
                    setInterviewFormData({
                      ...interviewFormData,
                      notes: e.target.value,
                    })
                  }
                  placeholder="Any special instructions..."
                  rows={3}
                  className="rounded-xl border-2 border-[#000000] min-h-[100px]"
                />
              </div>
            </div>
          </ScrollArea>
          <DialogFooter className="p-6 border-t bg-slate-50 dark:bg-slate-900/50 gap-3">
            <Button
              variant="outline"
              className="flex-1 rounded-xl"
              onClick={() => setIsInterviewDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              className="flex-1 rounded-xl bg-violet-600 hover:bg-violet-700"
              onClick={
                selectedInterview
                  ? handleUpdateInterview
                  : handleCreateInterview
              }
              disabled={isCreating || isUpdating}
            >
              {(isCreating || isUpdating) && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {selectedInterview ? "Update" : "Schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Interview & Feedback Dialog */}
      {/* View Interview & Feedback Dialog */}
      <Dialog
        open={isViewInterviewDialogOpen}
        onOpenChange={setIsViewInterviewDialogOpen}
      >
        <DialogContent className="max-w-3xl w-[95vw] max-h-[90vh] flex flex-col p-0 overflow-hidden border-2 border-[#000000] rounded-2xl shadow-2xl bg-white dark:bg-slate-900">
          <DialogHeader className="!border-b-2 !border-[#000000] shrink-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 pr-12 min-w-0">
              <div className="min-w-0 flex-1">
                <DialogTitle
                  className="text-xl font-bold tracking-tight truncate text-slate-900"
                  title={`${selectedInterview?.candidate_name} • ${selectedInterview?.vacancy_title}`}
                >
                  Interview Details
                </DialogTitle>
                <DialogDescription
                  className="truncate text-xs font-medium text-slate-600 mt-0.5"
                  title={`${selectedInterview?.candidate_name} • ${selectedInterview?.vacancy_title}`}
                >
                  {selectedInterview?.candidate_name || "Candidate"} •{" "}
                  {selectedInterview?.vacancy_title || "Position"}
                </DialogDescription>
              </div>
              {selectedInterview?.status && (
                <Badge
                  className={cn(
                    "capitalize px-3 py-1 font-semibold text-xs shrink-0 self-start sm:self-center border shadow-sm",
                    selectedInterview?.status === "scheduled" &&
                    "bg-blue-600 hover:bg-blue-700 text-white border-blue-700",
                    selectedInterview?.status === "completed" &&
                    "bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700",
                    selectedInterview?.status === "cancelled" &&
                    "bg-red-600 hover:bg-red-700 text-white border-red-700",
                    selectedInterview?.status === "rescheduled" &&
                    "bg-amber-600 hover:bg-amber-700 text-white border-amber-700",
                    selectedInterview?.status === "no_show" &&
                    "bg-slate-600 hover:bg-slate-700 text-white border-slate-700",
                  )}
                >
                  {selectedInterview?.status === "no_show"
                    ? "No Show"
                    : selectedInterview?.status?.replace("-", " ")}
                </Badge>
              )}
            </div>
          </DialogHeader>

          {selectedInterview && (
            <div className="p-6 space-y-6 overflow-y-auto overflow-x-hidden flex-1 min-w-0 bg-white dark:bg-slate-900">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 dark:bg-slate-900/50 p-4 rounded-xl border-2 border-[#000000] min-w-0">
                <div className="col-span-2 min-w-0">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Schedule
                  </span>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {selectedInterview.start_time
                      ? formatInstantInIST(
                          selectedInterview.start_time,
                          "MMM dd, yyyy",
                          "N/A",
                          { assumeNaiveIST: true },
                        )
                      : "N/A"}{" "}
                    |{" "}
                    {selectedInterview.start_time
                      ? formatInstantInIST(
                          selectedInterview.start_time,
                          "hh:mm a",
                          "",
                          { assumeNaiveIST: true },
                        )
                      : ""}
                    {selectedInterview.end_time
                      ? ` - ${formatInstantInIST(
                          selectedInterview.end_time,
                          "hh:mm a",
                          "",
                          { assumeNaiveIST: true },
                        )}`
                      : ""}
                  </p>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Mode
                  </span>
                  <p className="text-sm font-medium capitalize text-slate-800 dark:text-slate-200">
                    {selectedInterview.mode || "N/A"}
                  </p>
                </div>
                <div className="min-w-0">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Round
                  </span>
                  <p className="text-sm font-medium capitalize text-slate-800 dark:text-slate-200">
                    {selectedInterview.round_type || "N/A"}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-4 min-w-0 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                    Interviewer(s)
                  </span>
                  <p className="text-sm font-medium break-words [overflow-wrap:anywhere] [word-break:break-word] leading-relaxed text-slate-800 dark:text-slate-200">
                    {selectedInterview.interviewer_name ||
                      (selectedInterview.panel_members &&
                        selectedInterview.panel_members.length > 0
                        ? selectedInterview.panel_members
                          .map((id) => {
                            const emp = allEmployees.find(
                              (e) => Number(e.id || e.user_id) === Number(id),
                            );
                            return emp ? emp.name : `ID: ${id}`;
                          })
                          .join(", ")
                        : "Not assigned")}
                  </p>
                </div>
              </div>

              {selectedInterview.location && (
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Location / Link
                  </Label>
                  <div className="p-3 bg-slate-50 dark:bg-slate-900/50 rounded-xl border-2 border-[#000000] min-w-0 overflow-hidden">
                    <p className="text-sm font-medium break-words [overflow-wrap:anywhere] [word-break:break-word] text-slate-800 dark:text-slate-200">
                      {selectedInterview.location.startsWith("http") ? (
                        <a
                          href={selectedInterview.location}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 dark:text-blue-400 underline break-all inline-block max-w-full"
                        >
                          {selectedInterview.location}
                        </a>
                      ) : (
                        <span className="break-words [overflow-wrap:anywhere] [word-break:break-word]">
                          {selectedInterview.location}
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              )}

              {selectedInterview.notes && (
                <div className="space-y-1.5 min-w-0">
                  <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Notes
                  </Label>
                  <p className="text-sm bg-slate-50 dark:bg-slate-900/50 p-3 rounded-xl border-2 border-[#000000] whitespace-pre-wrap break-words [overflow-wrap:anywhere] [word-break:break-word] italic text-slate-800 dark:text-slate-200">
                    {selectedInterview.notes}
                  </p>
                </div>
              )}

              <div className="border-t border-slate-200 dark:border-slate-800 pt-6 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4 min-w-0">
                  <h3 className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Star className="h-5 w-5 text-amber-500 fill-amber-500" />
                    Interview Feedback
                  </h3>
                  <Button
                    size="sm"
                    className="gap-2 shrink-0 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-xl shadow-sm"
                    onClick={() => {
                      resetFeedbackForm();
                      setSelectedFeedback(null);
                      setIsFeedbackDialogOpen(true);
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    {feedback.length > 0
                      ? "Add Another Feedback"
                      : "Submit Feedback"}
                  </Button>
                </div>

                {isLoading ? (
                  <div className="flex justify-center py-4">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  </div>
                ) : feedback.length === 0 ? (
                  <div className="text-center py-10 bg-slate-50 dark:bg-slate-900/20 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
                    <p className="text-sm text-muted-foreground">
                      No feedback submitted yet for this interview.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4 min-w-0">
                    {feedback.map((f) => (
                      <Card
                        key={f.feedback_id}
                        className="overflow-hidden border-2 border-[#000000] min-w-0"
                      >
                        <div className="bg-slate-50 dark:bg-slate-800/50 px-4 py-2.5 flex items-center justify-between gap-3 border-b-2 border-[#000000] min-w-0">
                          <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">
                            By {f.interviewer_name || "Interviewer"}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                              onClick={() => {
                                setSelectedFeedback(f);
                                {
                                  const tech = f.technical_rating || 3;
                                  const comm = f.communication_rating || 3;
                                  setFeedbackFormData({
                                    rating: (tech + comm) / 2,
                                    feedback_summary: f.feedback_summary || "",
                                    technical_rating: tech,
                                    communication_rating: comm,
                                    strengths: f.strengths || "",
                                    weaknesses: f.weaknesses || "",
                                    recommendation: f.recommendation,
                                    comments: f.comments || "",
                                  });
                                }
                                setIsFeedbackDialogOpen(true);
                              }}
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive hover:bg-red-50 dark:hover:bg-red-950/30"
                              onClick={() =>
                                handleDeleteFeedback(f.feedback_id)
                              }
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                        <CardContent className="pt-4 space-y-4 min-w-0">
                          <div className="space-y-3 min-w-0">
                            {f.feedback_summary && (
                              <div className="bg-blue-50/50 dark:bg-blue-900/10 p-3 rounded-lg border-2 border-[#000000] min-w-0 overflow-hidden">
                                <span className="text-[10px] uppercase font-bold text-blue-700 dark:text-blue-400 block mb-1">
                                  Feedback Summary
                                </span>
                                <p className="text-sm font-medium break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap text-slate-800 dark:text-slate-200">
                                  {f.feedback_summary}
                                </p>
                              </div>
                            )}

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 min-w-0">
                              <div className="min-w-0">
                                <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                                  Overall Rating
                                </span>
                                <div className="flex items-center gap-1">
                                  <span className="font-bold text-blue-600 text-sm">
                                    {f.rating}
                                  </span>
                                </div>
                              </div>
                              <div className="min-w-0">
                                <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                                  Recommendation
                                </span>
                                <Badge
                                  className={cn(
                                    "capitalize text-xs font-semibold px-2.5 py-0.5 border shadow-sm",
                                    f.recommendation === "hire"
                                      ? "bg-green-100 text-green-700 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-400 border-green-200"
                                      : f.recommendation === "reject"
                                        ? "bg-red-100 text-red-700 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400 border-red-200"
                                        : "bg-yellow-100 text-yellow-700 hover:bg-yellow-100 dark:bg-yellow-900/30 dark:text-yellow-400 border-yellow-200",
                                  )}
                                >
                                  {f.recommendation}
                                </Badge>
                              </div>
                              {f.technical_rating !== undefined &&
                                f.technical_rating !== null && (
                                  <div className="min-w-0">
                                    <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                                      Technical
                                    </span>
                                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                                      {f.technical_rating}/5
                                    </span>
                                  </div>
                                )}
                              {f.communication_rating !== undefined &&
                                f.communication_rating !== null && (
                                  <div className="min-w-0">
                                    <span className="text-[10px] uppercase font-bold text-muted-foreground block mb-1">
                                      Communication
                                    </span>
                                    <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                                      {f.communication_rating}/5
                                    </span>
                                  </div>
                                )}
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0">
                              {f.strengths && (
                                <div className="space-y-1 min-w-0 overflow-hidden">
                                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                                    Strengths
                                  </span>
                                  <p className="text-xs text-slate-600 dark:text-slate-400 break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap">
                                    {f.strengths}
                                  </p>
                                </div>
                              )}
                              {f.weaknesses && (
                                <div className="space-y-1 min-w-0 overflow-hidden">
                                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                                    Areas for Improvement
                                  </span>
                                  <p className="text-xs text-slate-600 dark:text-slate-400 break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap">
                                    {f.weaknesses}
                                  </p>
                                </div>
                              )}
                            </div>

                            {f.comments && (
                              <div className="space-y-1 min-w-0 overflow-hidden">
                                <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                                  Detailed Comments
                                </span>
                                <p className="text-xs text-slate-600 dark:text-slate-400 italic break-words [overflow-wrap:anywhere] [word-break:break-word] whitespace-pre-wrap">
                                  "{f.comments}"
                                </p>
                              </div>
                            )}
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <DialogFooter className="shrink-0 border-t border-slate-200 dark:border-slate-800 p-4 flex sm:justify-end">
            <Button
              variant="outline"
              onClick={() => setIsViewInterviewDialogOpen(false)}
              className="rounded-xl font-bold"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Submit/Edit Feedback Dialog */}
      <Dialog
        open={isFeedbackDialogOpen}
        onOpenChange={setIsFeedbackDialogOpen}
      >
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto border-2 border-[#000000]">
          <DialogHeader>
            <DialogTitle>
              {selectedFeedback ? "Edit Feedback" : "Submit Interview Feedback"}
            </DialogTitle>
            <DialogDescription>
              Evaluate the candidate based on their performance in the
              interview.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 py-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <Label htmlFor="f_rating">Overall Rating</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="f_rating"
                    type="number"
                    value={feedbackFormData.rating}
                    readOnly
                    className="bg-slate-50 dark:bg-slate-900 border-none font-bold text-blue-600"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="f_tech_rating">Technical Rating (1-5)</Label>
                <Input
                  id="f_tech_rating"
                  type="number"
                  min="1"
                  max="5"
                  value={feedbackFormData.technical_rating}
                  onChange={(e) => {
                    let tech = parseInt(e.target.value) || 0;
                    if (tech > 5) tech = 5;
                    if (tech < 0) tech = 0;
                    const comm = feedbackFormData.communication_rating || 0;
                    setFeedbackFormData({
                      ...feedbackFormData,
                      technical_rating: tech,
                      rating: (tech + comm) / 2,
                    });
                  }}
                  className="border-2 border-[#000000]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="f_comm_rating">Communication (1-5)</Label>
                <Input
                  id="f_comm_rating"
                  type="number"
                  min="1"
                  max="5"
                  value={feedbackFormData.communication_rating}
                  onChange={(e) => {
                    let comm = parseInt(e.target.value) || 0;
                    if (comm > 5) comm = 5;
                    if (comm < 0) comm = 0;
                    const tech = feedbackFormData.technical_rating || 0;
                    setFeedbackFormData({
                      ...feedbackFormData,
                      communication_rating: comm,
                      rating: (tech + comm) / 2,
                    });
                  }}
                  className="border-2 border-[#000000]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="f_summary">Feedback Summary *</Label>
              <Input
                id="f_summary"
                value={feedbackFormData.feedback_summary}
                onChange={(e) =>
                  setFeedbackFormData({
                    ...feedbackFormData,
                    feedback_summary: e.target.value,
                  })
                }
                placeholder="e.g. Cleared HR phone round"
                className="border-2 border-[#000000]"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="f_recommendation">Final Recommendation *</Label>
              <Select
                value={feedbackFormData.recommendation}
                onValueChange={(value: any) =>
                  setFeedbackFormData({
                    ...feedbackFormData,
                    recommendation: value,
                  })
                }
              >
                <SelectTrigger className="border-2 border-[#000000]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hire">Hire</SelectItem>
                  <SelectItem value="reject">Reject</SelectItem>
                  <SelectItem value="hold">On Hold</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="f_strengths">Strengths</Label>
                <Textarea
                  id="f_strengths"
                  value={feedbackFormData.strengths}
                  onChange={(e) =>
                    setFeedbackFormData({
                      ...feedbackFormData,
                      strengths: e.target.value,
                    })
                  }
                  placeholder="What did the candidate do well?"
                  rows={4}
                  className="border-2 border-[#000000]"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="f_weaknesses">
                  Weaknesses / Areas for Improvement
                </Label>
                <Textarea
                  id="f_weaknesses"
                  value={feedbackFormData.weaknesses}
                  onChange={(e) =>
                    setFeedbackFormData({
                      ...feedbackFormData,
                      weaknesses: e.target.value,
                    })
                  }
                  placeholder="Where did the candidate fall short?"
                  rows={4}
                  className="border-2 border-[#000000]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="f_comments">Additional Comments</Label>
              <Textarea
                id="f_comments"
                value={feedbackFormData.comments}
                onChange={(e) =>
                  setFeedbackFormData({
                    ...feedbackFormData,
                    comments: e.target.value,
                  })
                }
                placeholder="Overall impression and any other feedback..."
                rows={3}
                className="border-2 border-[#000000]"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsFeedbackDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={
                selectedFeedback ? handleUpdateFeedback : handleCreateFeedback
              }
              disabled={isCreating || isUpdating}
            >
              {isCreating ||
                (isUpdating && (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ))}
              {selectedFeedback ? "Update Feedback" : "Submit Feedback"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
