import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
    Video,
    Plus,
    Calendar,
    Clock,
    MoreVertical,
    Search,
    Briefcase,
    Users2,
    FolderKanban,
    Trash2,
    CalendarDays,
    Edit2,
    ExternalLink,
    Users,
    Loader2,
    X,
    BellRing
} from 'lucide-react';
import SummaryCard from "@/components/ui/SummaryCard";
import { useAuth } from '@/contexts/AuthContext';
import { apiService } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/use-toast";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Checkbox } from "@/components/ui/checkbox";
import {
    formatInstantInIST,
    getISTYearMonthDay,
    parseISTDateTimeLocal,
    parseISTInstant,
    toISTDateTimeLocalValue,
} from "@/utils/istCalendar";
import { getSyncedNowMs } from "@/services/serverTime";
import {
    buildMeetingEditReminderPatch,
    normalizeMeetingReminderMinutes,
    normalizeMeetingReminderSentAt,
} from "@/utils/meetingReminders";
import { MeetingReminderSelector } from "@/components/meetings/MeetingReminderSelector";
import { formatReminderDurationLabel } from "@/utils/meetingReminderUI";
import {
    parseMeetingNavigationParams,
    resolveMeetingNavigationTarget,
} from "@/utils/meetingNotifications";

interface Meeting {
    id: number;
    title: string;
    description: string;
    start_time: string;
    end_time: string;
    meeting_url: string;
    created_by_name: string;
    created_by_id: number;
    participants?: {
        id?: number;
        user_id?: number;
        user_name?: string;
        name?: string;
    }[];
    type?: "company" | "team" | "project" | "one-to-one";
    team_name?: string;
    project_name?: string;
    team_id?: number;
    project_id?: number;
    reminder_minutes?: number | null;
    reminder_sent_at?: string | null;
    reminderMinutes?: number | null;
    reminderSentAt?: string | null;
}

type MeetingFormErrors = {
    type?: string;
    title?: string;
    start_time?: string;
    end_time?: string;
    team_id?: string;
    project_id?: string;
    meeting_url?: string;
    description?: string;
};

const MEETING_FIELD_ORDER: Array<{ key: keyof MeetingFormErrors; id: string }> = [
    { key: "type", id: "meeting-type" },
    { key: "title", id: "meeting-title" },
    { key: "start_time", id: "meeting-start-time" },
    { key: "end_time", id: "meeting-end-time" },
    { key: "team_id", id: "meeting-team-id" },
    { key: "project_id", id: "meeting-project-id" },
    { key: "meeting_url", id: "meeting-url" },
    { key: "description", id: "meeting-agenda" },
];

const MEETING_API_FIELD_MAP: Record<string, keyof MeetingFormErrors> = {
    description: "description",
    agenda: "description",
    title: "title",
    meeting_title: "title",
    meeting_url: "meeting_url",
    url: "meeting_url",
    start_time: "start_time",
    end_time: "end_time",
    type: "type",
    meeting_type: "type",
    team_id: "team_id",
    department: "team_id",
    department_id: "team_id",
    project_id: "project_id",
    project: "project_id",
};

const MEETING_FIELD_LABEL: Record<keyof MeetingFormErrors, string> = {
    type: "Meeting type",
    title: "Meeting title",
    start_time: "Start time",
    end_time: "End time",
    team_id: "Department",
    project_id: "Project",
    meeting_url: "Meeting URL",
    description: "Agenda",
};

const MIN_MEETING_YEAR = 2000;
const MAX_MEETING_YEARS_AHEAD = 5;
const getMaxMeetingYear = () => getISTYearMonthDay().year + MAX_MEETING_YEARS_AHEAD;
const getMinMeetingDateTimeAttr = () => `${MIN_MEETING_YEAR}-01-01T00:00`;
const getMaxMeetingDateTimeAttr = () => `${getMaxMeetingYear()}-12-31T23:59`;

const validateMeetingDateTime = (value: string, label: string): string | undefined => {
    if (!value) {
        return `${label} is required`;
    }
    const yearMatch = value.match(/^(\d+)-(\d{2})-(\d{2})T/);
    const maxYear = getMaxMeetingYear();
    if (yearMatch && yearMatch[1].length !== 4) {
        return `${label} must use a valid 4-digit year (${MIN_MEETING_YEAR}–${maxYear})`;
    }
    const parsed = parseISTDateTimeLocal(value);
    if (!parsed) {
        return `Please enter a valid ${label.toLowerCase()}`;
    }
    const year = getISTYearMonthDay(parsed).year;
    if (year < MIN_MEETING_YEAR || year > maxYear) {
        return `${label} year must be between ${MIN_MEETING_YEAR} and ${maxYear}`;
    }
    return undefined;
};

const validateMeetingDateRange = (
    startTime: string,
    endTime: string
): { startError?: string; endError?: string } => {
    const startError = validateMeetingDateTime(startTime, "Start time");
    let endError = validateMeetingDateTime(endTime, "End time");

    const parsedStart = !startError ? parseISTDateTimeLocal(startTime) : null;
    const parsedEnd = !endError ? parseISTDateTimeLocal(endTime) : null;
    if (!startError && !endError && parsedStart && parsedEnd && parsedEnd.getTime() <= parsedStart.getTime()) {
        endError = "End time must be after start time";
    }

    return { startError, endError };
};

const meetingFieldLabelClass = "text-[10px] uppercase font-black tracking-widest leading-none text-slate-400";

const RequiredMark = () => (
    <span className="ml-0.5 font-black !text-red-600" style={{ color: "#dc2626" }} aria-hidden="true">*</span>
);

const friendlyMeetingFieldMessage = (field: keyof MeetingFormErrors, raw: string) => {
    const label = MEETING_FIELD_LABEL[field];
    const text = raw.replace(/^Value error,\s*/i, "").trim();
    if (/at least 1 character/i.test(text) || /field required/i.test(text) || /^missing$/i.test(text) || /none is not an allowed/i.test(text)) {
        return `${label} is required`;
    }
    return `${label} ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
};

const mapMeetingApiErrors = (message: string): MeetingFormErrors => {
    const errors: MeetingFormErrors = {};
    message.split(";").map((part) => part.trim()).filter(Boolean).forEach((part) => {
        const match = part.match(/^([^:]+):\s*(.+)$/);
        if (!match) return;
        const key = match[1].trim().toLowerCase().replace(/\s+/g, "_");
        const field = MEETING_API_FIELD_MAP[key];
        if (!field || errors[field]) return;
        errors[field] = friendlyMeetingFieldMessage(field, match[2]);
    });
    return errors;
};

const focusMeetingField = (field: keyof MeetingFormErrors) => {
    const target = MEETING_FIELD_ORDER.find((item) => item.key === field);
    if (!target) return;
    window.requestAnimationFrame(() => {
        const el = document.getElementById(target.id);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        if (el && typeof el.focus === "function") {
            try {
                el.focus({ preventScroll: true });
            } catch {
                el.focus();
            }
        }
    });
};

const MeetingsPage: React.FC = () => {
    const { user } = useAuth();
    const userRoleRaw = (user?.role || "").toLowerCase();
    const isAdmin = userRoleRaw === "admin";
    const isHR = userRoleRaw === "hr" || userRoleRaw.includes("hr");
    const isManager = userRoleRaw === "manager" || userRoleRaw.includes("manager");
    const isTeamLead = userRoleRaw === "team_lead" || userRoleRaw === "teamlead" || userRoleRaw === "team lead" || userRoleRaw.includes("team") && userRoleRaw.includes("lead");
    const isEmployee = !isAdmin && !isHR && !isManager && !isTeamLead;



    const canCreateCompany = isAdmin;
    const canCreateTeam = isAdmin || isHR || isManager || isTeamLead;
    const canCreateProject = isAdmin || isHR || isManager || isTeamLead;
    const canCreateOneToOne = true;

    const [meetings, setMeetings] = useState<Meeting[]>([]);
    const [myMeetings, setMyMeetings] = useState<Meeting[]>([]);
    const [employees, setEmployees] = useState<any[]>([]);
    const [employeeProjectMembers, setEmployeeProjectMembers] = useState<any[]>([]);
    const [projectMembersLoading, setProjectMembersLoading] = useState(false);
    const [projectMembersError, setProjectMembersError] = useState<string | null>(null);
    const [projects, setProjects] = useState<any[]>([]);
    const [departments, setDepartments] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [mainTab, setMainTab] = useState<"all" | "my">("all");
    const [typeFilter, setTypeFilter] = useState("all");
    const [searchQuery, setSearchQuery] = useState("");
    const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
    const [selectedMeeting, setSelectedMeeting] = useState<Meeting | null>(null);
    const [viewMeeting, setViewMeeting] = useState<Meeting | null>(null);
    const [searchParams, setSearchParams] = useSearchParams();
    const lastConsumedMeetingParamRef = useRef<string | null>(null);
    const meetingNavRequestIdRef = useRef(0);
    const [participantSearchQuery, setParticipantSearchQuery] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [formErrors, setFormErrors] = useState<MeetingFormErrors>({});
    const ITEMS_PER_PAGE = 9;
    const [allPage, setAllPage] = useState(1);
    const [myPage, setMyPage] = useState(1);

    const [formData, setFormData] = useState({
        title: "",
        description: "",
        meeting_url: "",
        start_time: "",
        end_time: "",
        participant_ids: [] as number[],
        type: "one-to-one" as "company" | "team" | "project" | "one-to-one",
        team_id: undefined as number | undefined,
        project_id: undefined as number | undefined,
        reminder_minutes: null as number | null,
    });
    const [originalReminderMinutes, setOriginalReminderMinutes] = useState<number | null | undefined>(undefined);
    const [reminderTouched, setReminderTouched] = useState(false);

    const normalizeMeeting = (m: any): Meeting => {
        if (!m) return {} as Meeting;

        const id = m.id || m.meeting_id || m.meetingId || m.ID || m.meeting_details?.id;
        const titleText = m.title || m.meeting_title || m.subject || m.display_name || m.name || m.meeting_details?.title || m.description || m.meeting_details?.description || '';
        const titleLower = String(titleText).toLowerCase().trim();

        const deepFind = (obj: any, target: string): any => {
            if (!obj || typeof obj !== 'object') return null;
            if (obj[target]) return obj[target];
            if (Array.isArray(obj)) {
                for (const item of obj) {
                    const found = deepFind(item, target);
                    if (found) return found;
                }
            } else {
                for (const k in obj) {
                    const found = deepFind(obj[k], target);
                    if (found) return found;
                }
            }
            return null;
        };

        const projectId = m.project_id || m.projectId || m.project?.id || deepFind(m, 'project_id') || deepFind(m, 'projectId');
        const projectName = m.project_name || m.projectName || m.project?.name || deepFind(m, 'project_name') || deepFind(m, 'projectName');
        const teamId = m.team_id || m.teamId || m.department_id || m.departmentId || deepFind(m, 'team_id') || deepFind(m, 'department_id');
        const teamName = m.team_name || m.teamName || m.department_name || m.departmentName || deepFind(m, 'team_name') || deepFind(m, 'department_name');

        const rawTypeField = String(m.type || m.meeting_type || m.meetingType || m.category || m.meeting_details?.type || '').toLowerCase();

        let finalType: Meeting['type'] = 'company';

        const isProjectKeyword = titleLower.includes('project') || titleLower.includes('prj') || titleLower.includes('sprint') || titleLower.includes('scrum') || titleLower.includes('milestone') || titleLower.includes('development') || titleLower.includes('backlog');
        const isTeamKeyword = titleLower.includes('team') || titleLower.includes('dept') || titleLower.includes('huddle') || titleLower.includes('sync') || titleLower.includes('standup') || titleLower.includes('stand up') || titleLower.includes('group') || (titleLower.includes('meeting') && (titleLower.includes('daily') || titleLower.includes('weekly') || titleLower.includes('monthly')));

        // 1. Explicit priority based on API Type fields
        if (rawTypeField === 'project') {
            finalType = 'project';
        } else if (rawTypeField === 'team' || rawTypeField === 'department') {
            finalType = 'team';
        } else if (rawTypeField === 'one-to-one' || rawTypeField === '1:1') {
            finalType = 'one-to-one';
        } else if (rawTypeField === 'company' || rawTypeField === 'townhall') {
            finalType = 'company';
        }
        // 2. Specific keyword matches (Very high confidence)
        else if (titleLower.includes('1:1') || titleLower.includes('one to one') || titleLower.includes('one-to-one')) {
            finalType = 'one-to-one';
        } else if (titleLower.includes('townhall') || titleLower.includes('all hands') || titleLower.includes('company meet')) {
            finalType = 'company';
        }
        // 3. ID-based matching (High confidence)
        else if (projectId && String(projectId) !== '0' && String(projectId) !== 'null') {
            finalType = 'project';
        } else if (teamId && String(teamId) !== '0' && String(teamId) !== 'null') {
            finalType = 'team';
        }
        // 4. Name-based matching (Medium confidence)
        else if (projectName && String(projectName) !== 'null' && String(projectName) !== '') {
            finalType = 'project';
        } else if (teamName && String(teamName) !== 'null' && String(teamName) !== '') {
            finalType = 'team';
        }
        // 5. General Keyword-based matching (Lower confidence)
        else if (isProjectKeyword) {
            finalType = 'project';
        } else if (isTeamKeyword) {
            finalType = 'team';
        }
        // 6. Default heuristics
        else if (m.participants && Array.isArray(m.participants) && m.participants.length > 0 && m.participants.length <= 2) {
            finalType = 'one-to-one';
        } else {
            finalType = 'company';
        }

        const normalizedReminderMinutes =
            m.reminder_minutes !== undefined
                ? normalizeMeetingReminderMinutes(m.reminder_minutes)
                : m.reminderMinutes !== undefined
                    ? normalizeMeetingReminderMinutes(m.reminderMinutes)
                    : undefined;
        const normalizedReminderSentAt =
            m.reminder_sent_at !== undefined
                ? normalizeMeetingReminderSentAt(m.reminder_sent_at)
                : m.reminderSentAt !== undefined
                    ? normalizeMeetingReminderSentAt(m.reminderSentAt)
                    : undefined;

        return {
            ...m,
            id,
            type: finalType,
            team_id: teamId,
            team_name: teamName,
            project_id: projectId,
            project_name: projectName,
            ...(normalizedReminderMinutes !== undefined
                ? {
                    reminder_minutes: normalizedReminderMinutes,
                    reminderMinutes: normalizedReminderMinutes,
                }
                : {}),
            ...(normalizedReminderSentAt !== undefined
                ? {
                    reminder_sent_at: normalizedReminderSentAt,
                    reminderSentAt: normalizedReminderSentAt,
                }
                : {}),
        };
    };

    const loadEmployeeProjectMembers = async (sourceProjects?: any[]) => {
        const currentUserId = Number(user?.id ?? (user as any)?.user_id);
        const currentEmployeeCode = String((user as any)?.employee_id || "").trim().toLowerCase();

        if (!currentUserId && !currentEmployeeCode) {
            setEmployeeProjectMembers([]);
            return;
        }

        setProjectMembersLoading(true);
        setProjectMembersError(null);

        try {
            let projectList = sourceProjects;
            if (!projectList) {
                const projsData = await apiService.getProjects();
                projectList = Array.isArray(projsData)
                    ? projsData
                    : (projsData as any)?.projects || (projsData as any)?.data || [];
                setProjects(projectList);
            }

            if (!Array.isArray(projectList) || projectList.length === 0) {
                setEmployeeProjectMembers([]);
                return;
            }

            const projectsWithMembers = await Promise.all(
                projectList.map(async (proj: any) => {
                    const pid = Number(proj?.project_id ?? proj?.id ?? proj?.projectId);
                    const embeddedMembers = Array.isArray(proj?.members)
                        ? proj.members
                        : Array.isArray(proj?.project_members)
                            ? proj.project_members
                            : [];

                    let memberList = embeddedMembers;
                    if (pid && !Number.isNaN(pid) && memberList.length === 0) {
                        try {
                            const membersRes = await apiService.getProjectMembers(pid);
                            memberList = Array.isArray(membersRes)
                                ? membersRes
                                : membersRes?.members || membersRes?.data || [];
                        } catch {
                            memberList = [];
                        }
                    }

                    return { proj, pid, memberList };
                })
            );

            // Include only projects assigned to the logged-in employee
            const assignedProjects = projectsWithMembers.filter(({ proj, memberList }) => {
                const ownerIds = [
                    proj?.owner_id,
                    proj?.ownerId,
                    proj?.lead_id,
                    proj?.leadId,
                    proj?.team_lead_id,
                    proj?.manager_id,
                    proj?.managerId,
                    proj?.created_by_id,
                    proj?.created_by,
                    proj?.user_id,
                ]
                    .map((v) => Number(v))
                    .filter((v) => !Number.isNaN(v) && v > 0);

                if (currentUserId && ownerIds.includes(currentUserId)) {
                    return true;
                }

                if (proj?.is_member === true || proj?.assigned === true) {
                    return true;
                }

                const rawMemberIds = Array.isArray(proj?.member_ids)
                    ? proj.member_ids
                    : Array.isArray(proj?.user_ids)
                        ? proj.user_ids
                        : [];
                if (currentUserId && rawMemberIds.some((id: any) => Number(id) === currentUserId)) {
                    return true;
                }

                return (memberList || []).some((m: any) => {
                    const mUserId = Number(m?.user_id ?? m?.userId ?? m?.id);
                    const mEmpCode = String(m?.employee_id ?? m?.employeeId ?? "").trim().toLowerCase();
                    return (
                        (currentUserId && !Number.isNaN(mUserId) && mUserId === currentUserId) ||
                        (currentEmployeeCode && mEmpCode === currentEmployeeCode)
                    );
                });
            });

            // Deduplicate project members across all assigned projects
            const uniqueMembersMap = new Map<number, any>();
            assignedProjects.forEach(({ proj, memberList }) => {
                const projName = proj?.name || proj?.project_name || "";
                (memberList || []).forEach((m: any) => {
                    const memberId = Number(m?.user_id ?? m?.userId ?? m?.id);
                    if (!memberId || Number.isNaN(memberId)) return;
                    if (currentUserId && memberId === currentUserId) return;

                    const memberName =
                        m?.name ||
                        m?.user_name ||
                        m?.full_name ||
                        m?.employee_name ||
                        m?.display_name ||
                        (m?.first_name
                            ? `${m.first_name}${m.last_name ? ` ${m.last_name}` : ""}`.trim()
                            : "") ||
                        m?.email ||
                        `Member #${memberId}`;

                    const existing = uniqueMembersMap.get(memberId);
                    const existingProjects: string[] = existing?.projectNames || [];
                    const updatedProjects =
                        projName && !existingProjects.includes(projName)
                            ? [...existingProjects, projName]
                            : existingProjects;

                    uniqueMembersMap.set(memberId, {
                        ...existing,
                        ...m,
                        id: memberId,
                        user_id: memberId,
                        name:
                            existing?.name && !String(existing.name).startsWith("Member #")
                                ? existing.name
                                : memberName,
                        role: m?.role || m?.user_role || m?.member_role || existing?.role || "",
                        department: m?.department || m?.department_name || m?.branch || existing?.department || "",
                        projectNames: updatedProjects,
                    });
                });
            });

            const sortedMembers = Array.from(uniqueMembersMap.values()).sort((a, b) =>
                String(a.name || "").localeCompare(String(b.name || ""))
            );
            setEmployeeProjectMembers(sortedMembers);
        } catch (error: any) {
            console.error("Failed to fetch assigned project members:", error);
            setProjectMembersError(error?.message || "Failed to load project members.");
            setEmployeeProjectMembers([]);
        } finally {
            setProjectMembersLoading(false);
        }
    };

    const fetchData = async () => {
        try {
            setLoading(true);
            const [allMeetingsData, participationData, projectMeetingsData, teamMeetingsData, deptsData, projsData, empsData, managersData] = await Promise.all([
                apiService.getMeetings(),
                apiService.getMeetings({ as_creator: 'false' }).catch(() => []),
                apiService.getMeetings({ type: 'project' }).catch(() => []),
                apiService.getMeetings({ type: 'team' }).catch(() => []),
                apiService.getBranchs().catch(() => []),
                apiService.getProjects().catch(() => []),
                isEmployee ? Promise.resolve([]) : apiService.getEmployees().catch(() => []),
                isEmployee ? Promise.resolve([]) : apiService.getBranchManagers().catch(() => [])
            ]);

            const extractMeetings = (res: any) => {
                if (Array.isArray(res)) return res;
                if (res?.data && Array.isArray(res.data)) return res.data;
                if (res?.meetings && Array.isArray(res.meetings)) return res.meetings;
                if (res?.results && Array.isArray(res.results)) return res.results;
                if (res && typeof res === 'object') {
                    const arrays = Object.values(res).filter(v => Array.isArray(v));
                    if (arrays.length === 1) return arrays[0] as any[];
                }
                return [];
            };

            const rawAll = extractMeetings(allMeetingsData);
            const rawMy = extractMeetings(participationData);
            const rawProject = extractMeetings(projectMeetingsData).map((m: Record<string, unknown>) =>
                m && typeof m === 'object'
                    ? { ...m, type: (m.type as string) || (m.meeting_type as string) || (m.meetingType as string) || 'project' }
                    : m
            );
            const rawTeam = extractMeetings(teamMeetingsData).map((m: Record<string, unknown>) =>
                m && typeof m === 'object'
                    ? { ...m, type: (m.type as string) || (m.meeting_type as string) || (m.meetingType as string) || 'team' }
                    : m
            );

            // Merge all sources. normalizeMeeting will determine the type correctly from API fields.
            const mergedAll = [...rawAll, ...rawProject, ...rawTeam];

            const normalizedAll = mergedAll.map(normalizeMeeting).filter((m: Meeting) => m?.id);
            const normalizedMy = rawMy.map(normalizeMeeting).filter((m: Meeting) => m?.id);

            // De-duplicate by ID - ensures we have a unique set of meetings
            const uniqueAll = Array.from(new Map(normalizedAll.map(m => [m.id, m])).values());
            const uniqueMy = Array.from(new Map(normalizedMy.map(m => [m.id, m])).values());

            setMeetings(uniqueAll as Meeting[]);
            setMyMeetings(uniqueMy as Meeting[]);

            // Handle various department response formats
            let finalDepts = [];
            if (Array.isArray(deptsData)) finalDepts = deptsData;
            else if ((deptsData as any)?.departments) finalDepts = (deptsData as any).departments;
            else if ((deptsData as any)?.data) finalDepts = (deptsData as any).data;

            // Fallback for departments if empty
            if (finalDepts.length === 0) {
                try {
                    const names = await apiService.getDepartmentNames();
                    if (Array.isArray(names)) finalDepts = names.map((n: any, idx: number) => ({ id: n.id || n.code || idx, name: n.name }));
                } catch (e) { console.warn("Fallback depts fetch failed", e); }
            }
            setDepartments(finalDepts);

            const normalizedProjects = Array.isArray(projsData) ? projsData : (projsData as any)?.projects || (projsData as any)?.data || [];
            setProjects(normalizedProjects);

            if (isEmployee) {
                await loadEmployeeProjectMembers(normalizedProjects);
            }

            // Merge employees and managers for a complete list (Admin/HR/Manager/TL)
            let allEmployees = Array.isArray(empsData) ? empsData : (empsData as any)?.employees || (empsData as any)?.data || [];
            const allManagers = Array.isArray(managersData) ? managersData : (managersData as any)?.managers || (managersData as any)?.data || [];

            // Create a unique list based on ID — merge employees + managers
            const mergedMap = new Map();
            [...allEmployees, ...allManagers].forEach(person => {
                const id = person.user_id || person.userId || person.id || person.employee_id;
                if (id) {
                    const existing = mergedMap.get(String(id));
                    mergedMap.set(String(id), { ...existing, ...person });
                }
            });

            setEmployees(Array.from(mergedMap.values()));


        } catch (error) {
            console.error('Failed to fetch data:', error);
            toast({
                title: "Error",
                description: "Failed to load meetings data.",
                variant: "destructive"
            });
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
}, [user?.id, isEmployee]);

useEffect(() => {
    if (isCreateDialogOpen && isEmployee) {
        loadEmployeeProjectMembers(projects.length > 0 ? projects : undefined);
    }
}, [isCreateDialogOpen, isEmployee]);

useEffect(() => {
    const rawMeetingParam = searchParams.get("meetingId");
    const rawProjectParam = searchParams.get("projectId");
    if (!rawMeetingParam) {
        lastConsumedMeetingParamRef.current = null;
        return;
    }

    const intentKey = `${rawMeetingParam}:${rawProjectParam ?? ""}`;
    if (lastConsumedMeetingParamRef.current === intentKey || loading) {
        return;
    }

    const navRequestIdRef = meetingNavRequestIdRef;
    const requestId = ++navRequestIdRef.current;
    const { meetingId, projectId } = parseMeetingNavigationParams(searchParams.toString());
    const clearParamsIfCurrent = () => {
        setSearchParams((prev) => {
            const curMeeting = prev.get("meetingId");
            const curProject = prev.get("projectId");
            if (`${curMeeting ?? ""}:${curProject ?? ""}` !== intentKey) {
                return prev;
            }
            const next = new URLSearchParams(prev);
            next.delete("meetingId");
            next.delete("projectId");
            return next;
        }, { replace: true });
    };

    if (!meetingId) {
        lastConsumedMeetingParamRef.current = intentKey;
        clearParamsIfCurrent();
        return;
    }

    const resolution = resolveMeetingNavigationTarget(
        [...meetings, ...myMeetings],
        { meetingId, projectId },
    );

    if (resolution.status === "matched") {
        lastConsumedMeetingParamRef.current = intentKey;
        setViewMeeting(resolution.meeting);
        clearParamsIfCurrent();
        return;
    }

    if (resolution.status === "ambiguous") {
        lastConsumedMeetingParamRef.current = intentKey;
        toast({
            title: "Multiple Meetings Found",
            description: "Please select the meeting directly from the list below.",
        });
        clearParamsIfCurrent();
        return;
    }

    let cancelled = false;
    lastConsumedMeetingParamRef.current = intentKey;

    const lookupMeeting = async () => {
        try {
            const raw = projectId
                ? await apiService.getProjectMeeting(projectId, meetingId)
                : await apiService.getMeeting(meetingId);
            if (cancelled || meetingNavRequestIdRef.current !== requestId) return;
            const normalized = normalizeMeeting(raw);
            if (normalized?.id) {
                setViewMeeting(normalized);
            } else {
                toast({
                    title: "Meeting Unavailable",
                    description: "This meeting could not be found or may have been deleted.",
                    variant: "destructive",
                });
            }
        } catch (err: unknown) {
            if (cancelled || meetingNavRequestIdRef.current !== requestId) return;
            const status =
                err && typeof err === "object" && "status" in err
                    ? Number((err as { status?: unknown }).status)
                    : undefined;
            toast({
                title: status === 403 ? "Access Denied" : "Meeting Unavailable",
                description:
                    status === 403
                        ? "You do not have permission to view this meeting."
                        : "This meeting could not be found or may have been cancelled.",
                variant: "destructive",
            });
        } finally {
            if (!cancelled && meetingNavRequestIdRef.current === requestId) {
                clearParamsIfCurrent();
            }
        }
    };

    void lookupMeeting();
    return () => {
        cancelled = true;
        if (lastConsumedMeetingParamRef.current === intentKey && navRequestIdRef.current === requestId) {
            lastConsumedMeetingParamRef.current = null;
        }
    };
}, [searchParams, setSearchParams, loading, meetings, myMeetings, user?.id]);



const [dateFilter, setDateFilter] = useState("");

useEffect(() => {
    setAllPage(1);
    setMyPage(1);
}, [searchQuery, dateFilter]);

const activeMeetings = mainTab === "my" ? myMeetings : meetings;

// Reset pages when tab or filter changes
const handleMainTabChange = (tab: "all" | "my") => {
    setMainTab(tab);
    setAllPage(1);
    setMyPage(1);
};
const handleTypeFilterChange = (val: string) => {
    setTypeFilter(val);
    setAllPage(1);
    setMyPage(1);
};

const filteredMeetings = activeMeetings.filter((m) => {
    if (!m || !m.title) return false;
    const matchesSearch =
        m.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (m.description?.toLowerCase().includes(searchQuery.toLowerCase()) ?? false) ||
        (m.team_name?.toLowerCase().includes(searchQuery.toLowerCase()) ?? false) ||
        (m.project_name?.toLowerCase().includes(searchQuery.toLowerCase()) ?? false);

    let matchesDate = true;
    if (dateFilter && m.start_time) {
        matchesDate = formatInstantInIST(m.start_time, "yyyy-MM-dd", "", { assumeNaiveIST: true }) === dateFilter;
    }

    const mType = (m.type || "one-to-one").toLowerCase();
    let matchesType = (typeFilter === "all" || mType === typeFilter);

    return matchesSearch && matchesDate && matchesType;
});

// Pagination helpers
const currentPage = mainTab === "my" ? myPage : allPage;
const setCurrentPage = mainTab === "my" ? setMyPage : setAllPage;
const totalPages = Math.max(1, Math.ceil(filteredMeetings.length / ITEMS_PER_PAGE));
const paginatedMeetings = filteredMeetings.slice((currentPage - 1) * ITEMS_PER_PAGE, currentPage * ITEMS_PER_PAGE);

const PaginationBar = ({ page, total, onChange }: { page: number; total: number; onChange: (p: number) => void }) => {
    if (total <= 1) return null;
    return (
        <div className="flex items-center justify-center gap-2 mt-8">
            <button
                onClick={() => onChange(Math.max(1, page - 1))}
                disabled={page === 1}
                className="h-9 w-9 rounded-xl border-2 border-[#000000] bg-white flex items-center justify-center font-bold text-sm disabled:opacity-30 hover:bg-slate-100 transition-all"
            >&lt;</button>
            {Array.from({ length: total }, (_, i) => i + 1).map(p => (
                <button
                    key={p}
                    onClick={() => onChange(p)}
                    className={`h-9 w-9 rounded-xl border-2 font-bold text-sm transition-all ${p === page
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white border-[#000000] hover:bg-slate-100'
                        }`}
                >{p}</button>
            ))}
            <button
                onClick={() => onChange(Math.min(total, page + 1))}
                disabled={page === total}
                className="h-9 w-9 rounded-xl border-2 border-[#000000] bg-white flex items-center justify-center font-bold text-sm disabled:opacity-30 hover:bg-slate-100 transition-all"
            >&gt;</button>
        </div>
    );
};

const handleCreateMeeting = async () => {
    const nextErrors: MeetingFormErrors = {};

    if (!formData.type) {
        nextErrors.type = "Meeting type is required";
    }
    if (!formData.title.trim()) {
        nextErrors.title = "Meeting title is required";
    }
    const { startError, endError } = validateMeetingDateRange(formData.start_time, formData.end_time);
    if (startError) {
        nextErrors.start_time = startError;
    }
    if (endError) {
        nextErrors.end_time = endError;
    }
    if (formData.type === "team" && !isTeamLead && !formData.team_id) {
        nextErrors.team_id = "Department is required";
    }
    if (formData.type === "project" && !formData.project_id) {
        nextErrors.project_id = "Project is required";
    }
    if (!formData.meeting_url.trim()) {
        nextErrors.meeting_url = "Meeting URL is required";
    }
    if (!formData.description.trim()) {
        nextErrors.description = "Agenda is required";
    }

    setFormErrors(nextErrors);

    const firstInvalid = MEETING_FIELD_ORDER.find((f) => Boolean(nextErrors[f.key]));
    if (firstInvalid) {
        focusMeetingField(firstInvalid.key);
        const firstMsg = nextErrors[firstInvalid.key] || "Please fill in all required fields.";
        toast({
            title: /required/i.test(firstMsg) ? "Missing Information" : "Invalid Date or Time",
            description: firstMsg,
            variant: "destructive",
        });
        return;
    }

    try {
        setIsSubmitting(true);
        const startDate = parseISTDateTimeLocal(formData.start_time);
        const endDate = parseISTDateTimeLocal(formData.end_time);
        if (!startDate || !endDate) {
            toast({
                title: "Invalid Date or Time",
                description: "Please select valid start and end times.",
                variant: "destructive",
            });
            setIsSubmitting(false);
            return;
        }

        const originalStartLocal = selectedMeeting?.start_time
            ? toISTDateTimeLocalValue(selectedMeeting.start_time, { assumeNaiveIST: true })
            : "";
        const originalEndLocal = selectedMeeting?.end_time
            ? toISTDateTimeLocalValue(selectedMeeting.end_time, { assumeNaiveIST: true })
            : "";
        const formattedStartTime =
            selectedMeeting && originalStartLocal && formData.start_time === originalStartLocal
                ? formatInstantInIST(selectedMeeting.start_time, "yyyy-MM-dd HH:mm:ss", "", { assumeNaiveIST: true })
                : formatInstantInIST(startDate, "yyyy-MM-dd HH:mm:ss", "");
        const formattedEndTime =
            selectedMeeting && originalEndLocal && formData.end_time === originalEndLocal
                ? formatInstantInIST(selectedMeeting.end_time, "yyyy-MM-dd HH:mm:ss", "", { assumeNaiveIST: true })
                : formatInstantInIST(endDate, "yyyy-MM-dd HH:mm:ss", "");

        const payload: any = {
            title: formData.title.trim(),
            description: formData.description.trim(),
            meeting_url: formData.meeting_url.trim(),
            start_time: formattedStartTime,
            end_time: formattedEndTime,
            participant_ids: Array.from(
                new Set(
                    formData.participant_ids
                        .map((id) => Number(id))
                        .filter((id) => !Number.isNaN(id) && id > 0)
                )
            ),
            type: formData.type,
        };

        if (formData.type === 'team' && formData.team_id) {
            payload.team_id = formData.team_id;
            payload.department_id = formData.team_id;
            const dept = departments.find((d: any) => d.id === formData.team_id);
            if (dept) payload.team_name = dept.name;
        }
        if (formData.type === 'project' && formData.project_id) {
            payload.project_id = formData.project_id;
        }

        if (selectedMeeting) {
            // Backend uses exclude_unset=True for both Company & Project meetings: omit
            // unchanged reminder_minutes so existing config stays intact and reminder_sent_at
            // is not unnecessarily reset.
            if (originalReminderMinutes !== undefined) {
                Object.assign(
                    payload,
                    buildMeetingEditReminderPatch({
                        initialReminderMinutes: originalReminderMinutes,
                        nextReminderMinutes: formData.reminder_minutes,
                    }),
                );
            } else if (reminderTouched) {
                payload.reminder_minutes = formData.reminder_minutes;
            }
            if (formData.type === "project" && formData.project_id) {
                await apiService.updateProjectMeeting(formData.project_id, selectedMeeting.id, payload);
            } else {
                await apiService.updateMeeting(selectedMeeting.id, payload);
            }
            toast({ title: "Meeting Updated", description: "The meeting has been successfully updated." });
        } else {
            if (formData.type === "project" && formData.project_id) {
                payload.reminder_minutes = formData.reminder_minutes;
                await apiService.createProjectMeeting(formData.project_id, payload);
            } else {
                if (payload.participant_ids.length === 0) {
                    toast({
                        title: "Missing Participants",
                        description: "Please select at least one participant before scheduling.",
                        variant: "destructive",
                    });
                    setIsSubmitting(false);
                    return;
                }
                payload.reminder_minutes = formData.reminder_minutes;
                await apiService.createMeeting(payload);
            }
            toast({ title: "Meeting Scheduled", description: "The meeting has been successfully created." });
        }

        setIsCreateDialogOpen(false);
        setTypeFilter(formData.type);
        resetForm();
        fetchData();
    } catch (error: any) {
        console.error("Operation failed:", error);
        const message = error?.message || "Failed to save the meeting.";
        const apiFieldErrors = mapMeetingApiErrors(message);
        const firstApiField = MEETING_FIELD_ORDER.find((field) => Boolean(apiFieldErrors[field.key]));
        if (firstApiField) {
            setFormErrors((prev) => ({ ...prev, ...apiFieldErrors }));
            focusMeetingField(firstApiField.key);
            toast({
                title: "Error",
                description: apiFieldErrors[firstApiField.key] || message,
                variant: "destructive",
            });
        } else {
            toast({
                title: "Error",
                description: message,
                variant: "destructive",
            });
        }
    } finally {
        setIsSubmitting(false);
    }
};

const resetForm = () => {
    setFormData({
        title: "",
        description: "",
        meeting_url: "",
        start_time: "",
        end_time: "",
        participant_ids: [],
        type: "one-to-one",
        team_id: undefined,
        project_id: undefined,
        reminder_minutes: null,
    });
    setOriginalReminderMinutes(undefined);
    setReminderTouched(false);
    setSelectedMeeting(null);
    setParticipantSearchQuery("");
    setFormErrors({});
};

const openEditDialog = (meeting: Meeting) => {
    const hasReminderField =
        (Object.prototype.hasOwnProperty.call(meeting, "reminder_minutes") && meeting.reminder_minutes !== undefined) ||
        (Object.prototype.hasOwnProperty.call(meeting, "reminderMinutes") && meeting.reminderMinutes !== undefined);
    const normalizedOriginalReminder = hasReminderField
        ? normalizeMeetingReminderMinutes(meeting.reminder_minutes ?? meeting.reminderMinutes)
        : undefined;

    setSelectedMeeting(meeting);
    setOriginalReminderMinutes(normalizedOriginalReminder);
    setReminderTouched(false);
    setFormErrors({});
    setFormData({
        title: meeting.title,
        description: meeting.description || "",
        meeting_url: meeting.meeting_url,
        start_time: meeting.start_time ? toISTDateTimeLocalValue(meeting.start_time, { assumeNaiveIST: true }) : "",
        end_time: meeting.end_time ? toISTDateTimeLocalValue(meeting.end_time, { assumeNaiveIST: true }) : "",
        participant_ids: Array.from(
            new Set(
                (meeting.participants || [])
                    .map((p) => Number(p.user_id ?? (p as any).id))
                    .filter((id) => !Number.isNaN(id) && id > 0)
            )
        ),
        type: (meeting.type || "one-to-one") as any,
        team_id: meeting.team_id,
        project_id: meeting.project_id,
        reminder_minutes: normalizedOriginalReminder ?? null,
    });
    setIsCreateDialogOpen(true);
};

const handleDeleteMeeting = async (meeting: Meeting) => {
    if (!confirm("Are you sure you want to delete this meeting?")) return;
    try {
        if (meeting.type === "project" && meeting.project_id) {
            await apiService.deleteProjectMeeting(meeting.project_id, meeting.id);
        } else {
            await apiService.deleteMeeting(meeting.id);
        }
        toast({ title: "Meeting Deleted", description: "The meeting has been removed." });
        fetchData();
    } catch (error: any) {
        toast({
            title: "Error",
            description: error.message || "Failed to delete the meeting.",
            variant: "destructive",
        });
    }
};

const getBadgeColor = (type?: string) => {
    const t = (type || "").toLowerCase();
    switch (t) {
        case "company": return "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400";
        case "team": return "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400";
        case "project": return "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400";
        case "one-to-one": return "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400";
        default: return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
    }
};

const getDisplayName = (type?: string) => {
    const t = (type || "").toLowerCase();
    switch (t) {
        case "company": return "Townhall meeting";
        case "team": return "Team meeting";
        case "project": return "Project meeting";
        case "one-to-one": return "1:1 meeting";
        default: return "General meeting";
    }
};

const toggleParticipant = (userId: number) => {
    setFormData((prev) => {
        const id = Number(userId);
        if (isNaN(id)) return prev;
        const isSingleSelect = prev.type === "one-to-one" && !isEmployee;
        const has = prev.participant_ids.includes(id);
        let newIds = has
            ? prev.participant_ids.filter((item) => item !== id)
            : Array.from(new Set([...prev.participant_ids, id]));
        if (isSingleSelect) newIds = has ? [] : [id];
        return { ...prev, participant_ids: newIds };
    });
};

    const availableParticipantsSource = isEmployee ? employeeProjectMembers : employees;

    const filteredParticipants = useMemo(() => {
        const query = participantSearchQuery.toLowerCase().trim();
                const currentUserId = Number(user?.id ?? (user as any)?.user_id);

                return availableParticipantsSource.filter((emp: any) => {
                    const empId = Number(emp.user_id ?? emp.id);
                    if (!empId || Number.isNaN(empId) || empId === currentUserId) return false;

                    if (!isEmployee && formData.type === 'team' && formData.team_id) {
                        const dept = departments.find((d: any) => String(d.id) === String(formData.team_id));
                        const targetDeptName = (dept?.name || "").toLowerCase().trim();
                        const targetClean = targetDeptName.replace(/[^\p{L}\p{N}]/gu, "");

                        const empDeptId = emp.department_id || emp.departmentId || emp.branch_id || emp.branchId || (emp as any).department?.id;
                        const empDeptStr = (emp.department || emp.department_name || emp.branch || emp.branches || emp.designation || "").toLowerCase();
                        const empDepts = empDeptStr.split(/[,/|]+/).map((d: string) => d.trim().toLowerCase()).filter(Boolean);
                        const empDeptsClean = empDepts.map((d: string) => d.replace(/[^\p{L}\p{N}]/gu, ""));

                        const matchesId = empDeptId && String(empDeptId) === String(formData.team_id);
                        const matchesName = targetDeptName && (
                    empDepts.some((ed: string) => ed.includes(targetDeptName) || targetDeptName.includes(ed)) ||
                            (targetClean && empDeptsClean.some((ed: string) => ed.includes(targetClean) || targetClean.includes(ed)))
                );

                if (!matchesId && !matchesName) return false;
            }

            if (query) {
                const name = (emp.name || "").toLowerCase();
                const deptStr = (emp.department || emp.department_name || emp.branch || emp.branches || "").toLowerCase();
                const projectStr = Array.isArray(emp.projectNames) ? emp.projectNames.join(" ").toLowerCase() : "";
                if (!name.includes(query) && !deptStr.includes(query) && !projectStr.includes(query)) return false;
            }

            return true;
        });
    }, [availableParticipantsSource, participantSearchQuery, user?.id, isEmployee, formData.type, formData.team_id, departments]);

        const selectedParticipantItems = useMemo(() => {
            const byId = new Map<number, any>();
            availableParticipantsSource.forEach((emp: any) => {
                const id = Number(emp.user_id ?? emp.id);
                if (id && !Number.isNaN(id)) byId.set(id, emp);
            });
            (selectedMeeting?.participants || []).forEach((p: any) => {
                const id = Number(p.user_id ?? p.id);
                if (id && !Number.isNaN(id) && !byId.has(id)) {
                    byId.set(id, { user_id: id, id, name: p.user_name || p.name || `Member #${id}` });
                }
            });
            return formData.participant_ids
                .map((id) => byId.get(Number(id)))
                .filter(Boolean);
        }, [availableParticipantsSource, selectedMeeting, formData.participant_ids]);

        const selectAllParticipants = async () => {
            if (!isEmployee && formData.type === 'project' && formData.project_id) {
                try {
                    const members = await apiService.getProjectMembers(formData.project_id);
                    const memberList = Array.isArray(members) ? members : (members?.members || []);
                    const memberIds = Array.from(
                        new Set<number>(
                            memberList.map((m: any) => {
                                const mId = m.user_id || m.userId || m.id || m.employee_id;
                                return Number(mId);
                            }).filter((id: number) => !isNaN(id))
                        )
                    );
                    setFormData(prev => ({ ...prev, participant_ids: memberIds }));
                } catch (error) { console.error('Failed to fetch project members:', error); }
            } else {
                const ids = Array.from(
                    new Set(
                        filteredParticipants
                            .map((emp: any) => Number(emp.user_id ?? emp.id))
                            .filter((id: number) => !isNaN(id))
                    )
                );
                setFormData(prev => ({
                    ...prev,
                    participant_ids: Array.from(new Set([...prev.participant_ids, ...ids])),
                }));
            }
        };

        const deselectAll = () => setFormData((prev) => ({ ...prev, participant_ids: [] }));

        return (
            <div className="flex-1 flex flex-col h-full bg-[#f8fafc] dark:bg-[#020617] overflow-hidden">
                <div className="relative overflow-hidden flex flex-col sm:flex-row justify-between items-start sm:items-center gap-6 p-8 rounded-3xl bg-white dark:bg-slate-900 border-2 border-[#000000] shadow-sm mt-1">
                    <div className="absolute top-0 right-0 -mr-16 -mt-16 h-64 w-64 bg-blue-500/5 rounded-full blur-3xl pointer-events-none" />
                    <div className="absolute bottom-0 left-0 -ml-16 -mb-16 h-64 w-64 bg-indigo-500/5 rounded-full blur-3xl pointer-events-none" />
                    <div className="flex items-center gap-6">
                        <div className="h-16 w-16 bg-blue-600 rounded-3xl flex items-center justify-center text-white shadow-xl shadow-blue-500/20">
                            <Video className="h-8 w-8" />
                        </div>
                        <div>
                            <h1 style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "30px", fontWeight: "bold" }}>Meetings</h1>
                            <p style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>Schedule and manage your meetings</p>
                        </div>
                    </div>
                    <Button
                        onClick={() => { resetForm(); setIsCreateDialogOpen(true); }}
                        className="relative z-10 h-14 px-8 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold shadow-lg shadow-blue-500/10 transition-all active:scale-95"
                    >
                        <Plus className="h-5 w-5 mr-2 pointer-events-none" />
                        Schedule Meeting
                    </Button>

                    <Dialog open={isCreateDialogOpen} onOpenChange={(open) => { setIsCreateDialogOpen(open); if (!open) resetForm(); }}>
                        <DialogContent className="w-[95vw] sm:max-w-[650px] max-h-[90vh] !flex !flex-col rounded-[2rem] border-none shadow-2xl p-0 overflow-hidden [&>button]:text-white [&>button:hover]:bg-white/20">
                            <div className="dialog-header shrink-0 bg-gradient-to-br from-blue-600 to-indigo-700 px-6 py-5 pr-14 text-white">
                                <DialogTitle className="text-xl font-black uppercase tracking-tighter !text-white">
                                    {selectedMeeting ? 'Edit Meeting' : 'Schedule Meeting'}
                                </DialogTitle>
                                <DialogDescription className="!text-blue-100 font-medium opacity-80 uppercase text-[10px] tracking-widest mt-1">
                                    {selectedMeeting ? 'Update meeting details.' : 'Create a new meeting.'}
                                </DialogDescription>
                            </div>

                            <div className="!px-6 !py-5 space-y-5 flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5 items-start">
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-type" className={meetingFieldLabelClass}>
                                            Meeting Type <RequiredMark />
                                        </Label>
                                        <Select
                                            value={formData.type || "one-to-one"}
                                            onValueChange={(v: any) => {
                                                const newFormData = { ...formData, type: v, team_id: undefined, project_id: undefined, participant_ids: [] };

                                                if (v === 'company') {
                                                    newFormData.participant_ids = employees.map(emp => Number(emp.user_id || emp.id)).filter(id => !isNaN(id));
                                                } else if (v === 'team' && (isTeamLead || isManager) && user?.department) {
                                                    // Handle multi-department strings (e.g., "Engineering, HR" or "Engineering / HR")
                                                    const userDepts = (user.department || "").split(/[,/]+/).map(d => d.trim().toLowerCase()).filter(Boolean);
                                                    const myDept = departments.find(d => {
                                                        const deptName = (d.name || "").toLowerCase().trim();
                                                        const deptClean = deptName.replace(/[^\p{L}\p{N}]/gu, "");
                                                        return userDepts.some(ud => {
                                                            if (!ud) return false;
                                                            const udClean = ud.replace(/[^\p{L}\p{N}]/gu, "");
                                                            return deptName.includes(ud) || ud.includes(deptName) || (udClean && deptClean && (deptClean.includes(udClean) || udClean.includes(deptClean)));
                                                        }) || ((user as any).department_id && String(d.id) === String((user as any).department_id));
                                                    });

                                                    if (myDept) {
                                                        newFormData.team_id = myDept.id;
                                                    }
                                                }
                                                setFormData(newFormData);
                                                setFormErrors(prev => ({ ...prev, type: undefined, team_id: undefined, project_id: undefined }));
                                            }}
                                        >
                                            <SelectTrigger
                                                id="meeting-type"
                                                aria-invalid={Boolean(formErrors.type)}
                                                className={`rounded-xl h-11 w-full min-w-0 ${formErrors.type ? "!border-red-600 focus:!ring-red-600" : "border-slate-200"}`}
                                            >
                                                <SelectValue placeholder="Select type" />
                                            </SelectTrigger>
                                            <SelectContent className="rounded-xl">
                                                {canCreateCompany && <SelectItem value="company">Townhall meeting</SelectItem>}
                                                {canCreateTeam && <SelectItem value="team">Team meeting</SelectItem>}
                                                {canCreateProject && <SelectItem value="project">Project meeting</SelectItem>}
                                                {canCreateOneToOne && <SelectItem value="one-to-one">1:1 meeting</SelectItem>}
                                            </SelectContent>
                                        </Select>
                                        {formErrors.type && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.type}</p>
                                        )}
                                    </div>
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-title" className={meetingFieldLabelClass}>
                                            Meeting Title <RequiredMark />
                                        </Label>
                                        <Input
                                            id="meeting-title"
                                            placeholder="Meeting title"
                                            aria-invalid={Boolean(formErrors.title)}
                                            className={`rounded-xl h-11 w-full min-w-0 ${formErrors.title ? "!border-red-600 focus-visible:!ring-red-600" : ""}`}
                                            value={formData.title}
                                            onChange={e => {
                                                const value = e.target.value;
                                                setFormData({ ...formData, title: value });
                                                setFormErrors(prev => ({ ...prev, title: value.trim() ? undefined : "Meeting title is required" }));
                                            }}
                                        />
                                        {formErrors.title && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.title}</p>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-5 items-start">
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-start-time" className={meetingFieldLabelClass}>
                                            Start Time <RequiredMark />
                                        </Label>
                                        <Input
                                            id="meeting-start-time"
                                            type="datetime-local"
                                            min={getMinMeetingDateTimeAttr()}
                                            max={getMaxMeetingDateTimeAttr()}
                                            aria-invalid={Boolean(formErrors.start_time)}
                                            className={`rounded-xl h-11 w-full min-w-0 ${formErrors.start_time ? "!border-red-600 focus-visible:!ring-red-600" : ""}`}
                                            value={formData.start_time}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setFormData({ ...formData, start_time: val });
                                                const { startError, endError } = validateMeetingDateRange(val, formData.end_time);
                                                setFormErrors(prev => ({
                                                    ...prev,
                                                    start_time: startError,
                                                    end_time: formData.end_time ? endError : prev.end_time,
                                                }));
                                            }}
                                        />
                                        {formErrors.start_time && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.start_time}</p>
                                        )}
                                    </div>
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-end-time" className={meetingFieldLabelClass}>
                                            End Time <RequiredMark />
                                        </Label>
                                        <Input
                                            id="meeting-end-time"
                                            type="datetime-local"
                                            min={getMinMeetingDateTimeAttr()}
                                            max={getMaxMeetingDateTimeAttr()}
                                            aria-invalid={Boolean(formErrors.end_time)}
                                            className={`rounded-xl h-11 w-full min-w-0 ${formErrors.end_time ? "!border-red-600 focus-visible:!ring-red-600" : ""}`}
                                            value={formData.end_time}
                                            onChange={(e) => {
                                                const val = e.target.value;
                                                setFormData({ ...formData, end_time: val });
                                                const endError = formData.start_time
                                                    ? validateMeetingDateRange(formData.start_time, val).endError
                                                    : validateMeetingDateTime(val, "End time");
                                                setFormErrors(prev => ({
                                                    ...prev,
                                                    end_time: endError,
                                                }));
                                            }}
                                        />
                                        {formErrors.end_time && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.end_time}</p>
                                        )}
                                    </div>
                                </div>

                                <MeetingReminderSelector
                                    value={formData.reminder_minutes}
                                    originalValue={originalReminderMinutes ?? null}
                                    onChange={(nextMinutes) => {
                                        setReminderTouched(true);
                                        setFormData((prev) => ({ ...prev, reminder_minutes: nextMinutes }));
                                    }}
                                    startTime={formData.start_time}
                                    reminderSentAt={
                                        selectedMeeting &&
                                        originalReminderMinutes !== undefined &&
                                        formData.reminder_minutes === originalReminderMinutes &&
                                        formData.start_time ===
                                            (selectedMeeting.start_time
                                                ? toISTDateTimeLocalValue(selectedMeeting.start_time, { assumeNaiveIST: true })
                                                : "")
                                            ? (selectedMeeting.reminder_sent_at ?? selectedMeeting.reminderSentAt ?? null)
                                            : null
                                    }
                                    disabled={isSubmitting}
                                />

                                {formData.type === 'team' && !isTeamLead && (
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-team-id" className={meetingFieldLabelClass}>
                                            Select Department <RequiredMark />
                                        </Label>
                                        <Select value={formData.team_id?.toString() || ""} onValueChange={(v) => {
                                            const tId = v ? parseInt(v) : undefined;
                                            setFormData({ ...formData, team_id: tId, participant_ids: [] });
                                            setFormErrors(prev => ({ ...prev, team_id: tId ? undefined : "Department is required" }));
                                        }}>
                                            <SelectTrigger
                                                id="meeting-team-id"
                                                aria-invalid={Boolean(formErrors.team_id)}
                                                className={`rounded-xl h-11 w-full min-w-0 ${formErrors.team_id ? "!border-red-600 focus:!ring-red-600" : ""}`}
                                            >
                                                <SelectValue placeholder="Choose Department" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {departments.map((d: any) => <SelectItem key={d.id} value={d.id?.toString()}>{d.name || "Unnamed"}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                        {formErrors.team_id && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.team_id}</p>
                                        )}
                                    </div>
                                )}

                                {formData.type === 'project' && (
                                    <div className="grid gap-1.5 min-w-0">
                                        <Label htmlFor="meeting-project-id" className={meetingFieldLabelClass}>
                                            Select Project <RequiredMark />
                                        </Label>
                                        <Select
                                            value={formData.project_id?.toString() || ""}
                                            onValueChange={async (v) => {
                                                const pId = v ? parseInt(v) : undefined;
                                                const newFormData = { ...formData, project_id: pId, participant_ids: [] };
                                                setFormErrors(prev => ({ ...prev, project_id: pId ? undefined : "Project is required" }));
                                                if (pId) {
                                                    try {
                                                        const members = await apiService.getProjectMembers(pId);
                                                        const memberList = Array.isArray(members) ? members : (members?.members || []);
                                                        newFormData.participant_ids = memberList.map((m: any) => {
                                                            const mId = m.user_id || m.userId || m.id || m.employee_id;
                                                            return Number(mId);
                                                        }).filter((id: number) => !isNaN(id));
                                                    } catch (e) { console.error('Project member fetch error:', e); }
                                                }

                                                setFormData(newFormData);
                                            }}
                                        >
                                            <SelectTrigger
                                                id="meeting-project-id"
                                                aria-invalid={Boolean(formErrors.project_id)}
                                                className={`rounded-xl h-11 w-full min-w-0 ${formErrors.project_id ? "!border-red-600 focus:!ring-red-600" : ""}`}
                                            >
                                                <SelectValue placeholder="Choose Project" />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {projects.map((p: any) => <SelectItem key={p.project_id || p.id} value={(p.project_id || p.id)?.toString()}>{p.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                        {formErrors.project_id && (
                                            <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.project_id}</p>
                                        )}
                                    </div>
                                )}

                                <div className="grid gap-1.5 min-w-0">
                                    <Label htmlFor="meeting-url" className={meetingFieldLabelClass}>
                                        Meeting URL <RequiredMark />
                                    </Label>
                                    <Input
                                        id="meeting-url"
                                        placeholder="https://..."
                                        aria-invalid={Boolean(formErrors.meeting_url)}
                                        className={`rounded-xl h-11 w-full min-w-0 ${formErrors.meeting_url ? "!border-red-600 focus-visible:!ring-red-600" : ""}`}
                                        value={formData.meeting_url}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setFormData({ ...formData, meeting_url: val });
                                            setFormErrors(prev => ({ ...prev, meeting_url: val.trim() ? undefined : "Meeting URL is required" }));
                                        }}
                                    />
                                    {formErrors.meeting_url && (
                                        <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.meeting_url}</p>
                                    )}
                                </div>

                                <div className="grid gap-1.5 min-w-0">
                                    <Label htmlFor="meeting-agenda" className={meetingFieldLabelClass}>
                                        Agenda <RequiredMark />
                                    </Label>
                                    <Textarea
                                        id="meeting-agenda"
                                        placeholder="Agenda..."
                                        aria-invalid={Boolean(formErrors.description)}
                                        aria-required="true"
                                        className={`rounded-xl min-h-[88px] w-full resize-none ${formErrors.description ? "!border-red-600 focus-visible:!ring-red-600" : ""}`}
                                        value={formData.description}
                                        onChange={(e) => {
                                            const value = e.target.value;
                                            setFormData({ ...formData, description: value });
                                            setFormErrors(prev => ({ ...prev, description: value.trim() ? undefined : "Agenda is required" }));
                                        }}
                                    />
                                    {formErrors.description && (
                                        <p className="text-xs font-semibold text-red-600 leading-snug">{formErrors.description}</p>
                                    )}
                                </div>

                                <div className="space-y-3 min-w-0">
                                    <div className="flex items-center justify-between gap-3 min-h-4">
                                        <Label className={`${meetingFieldLabelClass} shrink-0`}>
                                            Participants
                                        </Label>
                                        <div className="flex items-center justify-end gap-3 min-w-0">
                                            <span className="text-[10px] uppercase text-blue-600 font-bold tracking-wide leading-none whitespace-nowrap">{formData.participant_ids.length} selected</span>
                                            {(isEmployee || formData.type !== 'one-to-one') && (
                                                <div className="flex items-center gap-3 shrink-0">
                                                    <button type="button" onClick={selectAllParticipants} className="text-[10px] uppercase font-bold leading-none text-blue-600 hover:underline">Select All</button>
                                                    <button type="button" onClick={deselectAll} className="text-[10px] uppercase font-bold leading-none text-rose-600 hover:underline">Clear</button>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {selectedParticipantItems.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 max-h-[72px] overflow-y-auto custom-scrollbar">
                                            {selectedParticipantItems.map((emp: any) => {
                                                const empId = Number(emp.user_id ?? emp.id);
                                                return (
                                                    <span
                                                        key={`selected-chip-${empId}`}
                                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-bold"
                                                    >
                                                        <span className="truncate max-w-[140px]">{emp.name}</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleParticipant(empId)}
                                                            className="hover:text-rose-600 focus:outline-none"
                                                            aria-label={`Remove ${emp.name}`}
                                                        >
                                                            <X className="h-3 w-3" />
                                                        </button>
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    )}

                                    <div className="relative">
                                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400 pointer-events-none" />
                                        <Input
                                            placeholder={isEmployee ? "Filter project members by name..." : "Filter by name or department..."}
                                            className="pl-10 h-11 w-full min-w-0 rounded-xl text-sm"
                                            value={participantSearchQuery}
                                            onChange={(e) => setParticipantSearchQuery(e.target.value)}
                                        />
                                    </div>

                                {
                                                    isEmployee && projectMembersLoading && employeeProjectMembers.length === 0 ? (
                                                        <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-slate-500 border border-dashed border-slate-200 rounded-2xl">
                                                            <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                                                            <span>Loading project members...</span>
                                                        </div>
                                                    ) : isEmployee && projectMembersError ? (
                                                        <div className="flex flex-col items-center justify-center gap-2 py-6 px-4 text-center border border-rose-200 bg-rose-50/50 rounded-2xl">
                                                            <p className="text-xs font-semibold text-rose-600">{projectMembersError}</p>
                                                            <button
                                                                type="button"
                                                                onClick={() => loadEmployeeProjectMembers()}
                                                                className="text-[10px] font-black uppercase text-blue-600 hover:underline"
                                                            >
                                                                Retry
                                                            </button>
                                                        </div>
                                                    ) : filteredParticipants.length === 0 ? (
                                                        <div className="py-6 px-4 text-center text-xs font-semibold text-slate-500 border border-dashed border-slate-200 rounded-2xl">
                                                            {participantSearchQuery.trim()
                                                                ? isEmployee
                                                                    ? "No matching project members found."
                                                                    : "No matching participants found."
                                                                : isEmployee
                                                                    ? "No members found in your assigned projects."
                                                                    : "No participants available."}
                                                        </div>
                                                    ) : (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch max-h-[200px] overflow-y-auto overflow-x-hidden custom-scrollbar pr-1">
                                            {filteredParticipants.map((emp: any) => {
                                                const empId = Number(emp.user_id ?? emp.id);
                                                const isSelected = formData.participant_ids.includes(empId);
                                                return (
                                                    <div key={empId} onClick={() => toggleParticipant(empId)} className={`flex items-center gap-3 p-3 rounded-2xl cursor-pointer border min-w-0 overflow-hidden transition-colors ${isSelected ? 'bg-blue-50 border-blue-200' : 'hover:bg-slate-50 border-slate-100'}`}>
                                                        <Checkbox checked={isSelected} className="pointer-events-none shrink-0" />
                                                        <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
                                                            <span className="text-sm font-semibold text-slate-900 truncate">{emp.name}</span>
                                                            {isEmployee && Array.isArray(emp.projectNames) && emp.projectNames.length > 0 ? (
                                                                <span className="text-xs text-slate-500 truncate font-medium">
                                                                    {emp.projectNames.join(', ')}
                                                                </span>
                                                            ) : (
                                                                emp.role && <span className="text-xs text-slate-500 uppercase font-medium truncate">{emp.role.replace(/_/g, ' ')}</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            </div>

                            <DialogFooter className="shrink-0 !px-6 !py-4 bg-slate-50 dark:bg-slate-900/50 !flex-row !justify-end !items-center gap-3 border-t">
                                <Button variant="ghost" onClick={() => setIsCreateDialogOpen(false)} className="rounded-xl h-11 px-6 font-bold text-sm">Cancel</Button>
                                <Button disabled={isSubmitting} onClick={handleCreateMeeting} className="rounded-xl h-11 bg-blue-600 text-white font-bold text-sm px-8">
                                    {isSubmitting ? "Saving..." : selectedMeeting ? "Update Meeting" : "Schedule Meeting"}
                                </Button>
                            </DialogFooter>
                        </DialogContent>
                    </Dialog>
                </div>

                <div className="flex-1 overflow-y-auto w-full custom-scrollbar">
                    <div className="max-w-7xl mx-auto px-6 py-8">
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-10">
                            <SummaryCard
                                title="All Meetings"
                                value={activeMeetings.length}
                                icon={Video}
                                iconColor="text-slate-600"
                                iconBg="bg-slate-50"
                                onClick={() => setTypeFilter('all')}
                            />
                            <SummaryCard
                                title="1:1 meeting"
                                value={activeMeetings.filter(m => m.type === 'one-to-one').length}
                                icon={Users}
                                iconColor="text-amber-600"
                                iconBg="bg-amber-50"
                                onClick={() => setTypeFilter('one-to-one')}
                            />
                            <SummaryCard
                                title="Townhall meeting"
                                value={activeMeetings.filter(m => m.type === 'company').length}
                                icon={Briefcase}
                                iconColor="text-indigo-600"
                                iconBg="bg-indigo-50"
                                onClick={() => setTypeFilter('company')}
                            />
                            <SummaryCard
                                title="Project meeting"
                                value={activeMeetings.filter(m => m.type === 'project').length}
                                icon={FolderKanban}
                                iconColor="text-blue-600"
                                iconBg="bg-blue-50"
                                onClick={() => setTypeFilter('project')}
                            />
                            <SummaryCard
                                title="Team meeting"
                                value={activeMeetings.filter(m => m.type === 'team').length}
                                icon={Users2}
                                iconColor="text-rose-600"
                                iconBg="bg-rose-50"
                                onClick={() => setTypeFilter('team')}
                            />
                        </div>

                        <div className="flex items-center justify-center gap-2 mb-6">
                            <button onClick={() => handleMainTabChange("all")} className={`h-10 px-6 rounded-2xl transition-all ${mainTab === "all" ? "bg-slate-900 text-white" : "bg-white text-slate-500 shadow-sm"}`} style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>All meetings</button>
                            <button onClick={() => handleMainTabChange("my")} className={`h-10 px-6 rounded-2xl transition-all ${mainTab === "my" ? "bg-slate-900 text-white" : "bg-white text-slate-500 shadow-sm"}`} style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>My meetings {myMeetings.length > 0 && <span className="ml-2 bg-blue-600 text-white px-2 rounded-full">{myMeetings.length}</span>}</button>
                        </div>

                        <Tabs value={typeFilter} onValueChange={handleTypeFilterChange} className="w-full">
                            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-8">
                                <TabsList className="h-auto min-h-14 p-1.5 rounded-[1.5rem] bg-white dark:bg-slate-900 shadow-sm border-2 border-[#000000] mx-auto xl:mx-0 flex-wrap justify-center">
                                    <TabsTrigger value="all" className="rounded-2xl px-5 data-[state=active]:bg-slate-900 data-[state=active]:text-white" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>All Meetings</TabsTrigger>
                                    <TabsTrigger value="one-to-one" className="rounded-2xl px-5 data-[state=active]:bg-amber-500 data-[state=active]:text-white" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>1:1 meeting</TabsTrigger>
                                    <TabsTrigger value="company" className="rounded-2xl px-5 data-[state=active]:bg-indigo-600 data-[state=active]:text-white" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>Townhall meeting</TabsTrigger>
                                    <TabsTrigger value="project" className="rounded-2xl px-5 data-[state=active]:bg-blue-600 data-[state=active]:text-white" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>Project meeting</TabsTrigger>
                                    <TabsTrigger value="team" className="rounded-2xl px-5 data-[state=active]:bg-rose-600 data-[state=active]:text-white" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "14px", fontWeight: "bold" }}>Team meeting</TabsTrigger>
                                </TabsList>
                                <div className="flex flex-wrap items-center justify-center xl:justify-end gap-3 shrink-0">
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                        <Input placeholder="Search..." className="pl-9 h-11 rounded-2xl border-2 border-[#000000] shadow-sm w-[200px] sm:w-[220px]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                                    </div>
                                    <Input type="date" min={`${MIN_MEETING_YEAR}-01-01`} max={`${getMaxMeetingYear()}-12-31`} className="h-11 border-2 border-[#000000] shadow-sm rounded-2xl w-[155px]" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }} value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
                                </div>
                            </div>

                            <TabsContent value={typeFilter}>
                                {loading ? (
                                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                        {[1, 2, 3].map(i => <div key={i} className="h-64 rounded-[2.5rem] bg-slate-100 animate-pulse" />)}
                                    </div>
                                ) : filteredMeetings.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center py-24 bg-white dark:bg-slate-900 rounded-[3rem] border-2 border-[#000000]">
                                        <Video className="h-10 w-10 text-slate-200 mb-6" />
                                        <h3 className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}>No Meetings Found</h3>
                                    </div>
                                ) : (
                                    <div className="space-y-12">
                                        {typeFilter === 'all' ? (
                                            <>
                                                {(['company', 'team', 'project', 'one-to-one'] as const).map(type => {
                                                    const grouped = paginatedMeetings.filter(m => m.type === type);
                                                    if (grouped.length === 0) return null;
                                                    return (
                                                        <div key={type} className="space-y-6">
                                                            <div className="flex items-center gap-4">
                                                                <h2 className="text-sm font-black text-slate-400">{getDisplayName(type)}s</h2>
                                                                <div className="h-px bg-slate-200 dark:bg-slate-800 flex-1 opacity-50" />
                                                                <Badge variant="outline" className="rounded-full px-3 py-0.5 text-[9px] font-black opacity-50">{filteredMeetings.filter(m => m.type === type).length}</Badge>
                                                            </div>
                                                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                                                                {grouped.map((meeting) => {
                                                                    const isSelfCreated = Number(meeting.created_by_id) === Number(user?.id);
                                                                    return (
                                                                        <Card key={meeting.id} className="group relative border-2 border-[#000000] shadow-sm bg-white dark:bg-slate-900 rounded-[2.5rem] overflow-hidden min-w-0 w-full">
                                                                            <div className={`absolute top-0 left-0 right-0 h-1.5 ${getBadgeColor(meeting.type).split(' ')[0]}`}></div>
                                                                            <CardHeader className="p-8 pb-4 min-w-0">
                                                                                <div className="flex justify-between items-start mb-6 gap-2">
                                                                                    <Badge className={`rounded-full px-4 py-1 shrink-0 ${getBadgeColor(meeting.type)}`} style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "12px", fontWeight: "bold" }}>{getDisplayName(meeting.type)}</Badge>
                                                                                    <DropdownMenu>
                                                                                        <DropdownMenuTrigger asChild><div className="h-10 w-10 rounded-2xl bg-slate-50 flex items-center justify-center text-slate-400 cursor-pointer shrink-0"><MoreVertical className="h-4 w-4" /></div></DropdownMenuTrigger>
                                                                                        <DropdownMenuContent align="end" className="rounded-xl">
                                                                                            <DropdownMenuItem onClick={() => setViewMeeting(meeting)} className="gap-2 uppercase py-3" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}><ExternalLink className="h-3.5 w-3.5" /> View</DropdownMenuItem>
                                                                                            {isSelfCreated && (
                                                                                                <>
                                                                                                    <DropdownMenuItem onClick={() => openEditDialog(meeting)} className="gap-2 uppercase py-3" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}><Edit2 className="h-3.5 w-3.5" /> Edit</DropdownMenuItem>
                                                                                                    <DropdownMenuItem onClick={() => handleDeleteMeeting(meeting)} className="gap-2 font-bold text-xs uppercase py-3 text-destructive"><Trash2 className="h-3.5 w-3.5" /> Delete</DropdownMenuItem>
                                                                                                </>
                                                                                            )}
                                                                                        </DropdownMenuContent>
                                                                                    </DropdownMenu>
                                                                                </div>
                                                                                <CardTitle className="mb-2 [overflow-wrap:anywhere] min-w-0 line-clamp-2 leading-snug" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "16px", fontWeight: "bold" }}>{meeting.title}</CardTitle>
                                                                                <CardDescription className="line-clamp-2 [overflow-wrap:anywhere] min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px" }}>{meeting.description}</CardDescription>
                                                                            </CardHeader>
                                                                            <CardContent className="p-8 pt-0 space-y-6 min-w-0">
                                                                                <div className="space-y-3">
                                                                                    <div className="flex items-center gap-3 text-slate-600"><Calendar className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>{meeting.start_time ? formatInstantInIST(meeting.start_time, 'EEEE, MMM do', 'TBD', { assumeNaiveIST: true }) : 'TBD'}</span></div>
                                                                                    <div className="flex items-center gap-3 text-slate-600"><Clock className="h-4 w-4" /><span style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>{meeting.start_time ? formatInstantInIST(meeting.start_time, 'hh:mm a', '--:--', { assumeNaiveIST: true }) : '--:--'} - {meeting.end_time ? formatInstantInIST(meeting.end_time, 'hh:mm a', '--:--', { assumeNaiveIST: true }) : '--:--'}</span></div>
                                                                                    {meeting.type === 'team' && meeting.team_name && (<div className="flex items-center gap-3 text-rose-600"><Users2 className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "12px", fontWeight: "bold" }}>{meeting.team_name}</span></div>)}
                                                                                    {meeting.type === 'project' && meeting.project_name && (<div className="flex items-center gap-3 text-emerald-600"><Briefcase className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "12px", fontWeight: "bold" }}>{meeting.project_name}</span></div>)}
                                                                                    {meeting.type === 'one-to-one' && meeting.created_by_name && (<div className="flex items-center gap-3" style={{ color: "#000000" }}><Users className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>{meeting.created_by_name}</span></div>)}
                                                                                </div>
                                                                                <div className="pt-6 border-t flex items-center justify-between">
                                                                                    <div className="flex -space-x-3">{meeting.participants?.slice(0, 3).map((p, i) => <div key={i} className="h-10 w-10 rounded-2xl border-4 border-white bg-slate-100 flex items-center justify-center font-bold text-xs" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", backgroundColor: "#F1F5F9" }}>{((p.user_name || p.name || "?")[0] || "?").toUpperCase()}</div>)}</div>
                                                                                    {(parseISTInstant(meeting.end_time, { assumeNaiveIST: true })?.getTime() ?? Infinity) < getSyncedNowMs() ? (
                                                                                        <Button disabled className="rounded-2xl bg-slate-200 px-6 h-11 cursor-not-allowed" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>Expired</Button>
                                                                                    ) : (
                                                                                        <Button asChild className="rounded-2xl bg-slate-900 hover:bg-blue-600 text-white font-black text-[10px] uppercase px-6 h-11">
                                                                                            <a href={meeting.meeting_url} target="_blank" rel="noopener noreferrer">Join Meeting <ExternalLink className="ml-2 h-3.5 w-3.5" /></a>
                                                                                        </Button>
                                                                                    )}
                                                                                </div>
                                                                            </CardContent>
                                                                        </Card>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                                <PaginationBar page={currentPage} total={totalPages} onChange={setCurrentPage} />
                                            </>
                                        ) : (
                                            <>
                                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                                                    {paginatedMeetings.map((meeting) => {
                                                        const isSelfCreated = Number(meeting.created_by_id) === Number(user?.id);
                                                        return (
                                                            <Card key={meeting.id} className="group relative border-2 border-[#000000] shadow-sm bg-white dark:bg-slate-900 rounded-[2.5rem] overflow-hidden min-w-0 w-full">
                                                                <div className={`absolute top-0 left-0 right-0 h-1.5 ${getBadgeColor(meeting.type).split(' ')[0]}`}></div>
                                                                <CardHeader className="p-8 pb-4 min-w-0">
                                                                    <div className="flex justify-between items-start mb-6 gap-2">
                                                                        <Badge className={`rounded-full px-4 py-1 shrink-0 font-black text-[9px] ${getBadgeColor(meeting.type)}`}>{getDisplayName(meeting.type)}</Badge>
                                                                        <DropdownMenu>
                                                                            <DropdownMenuTrigger asChild><div className="h-10 w-10 rounded-2xl bg-slate-50 flex items-center justify-center text-slate-400 cursor-pointer shrink-0"><MoreVertical className="h-4 w-4" /></div></DropdownMenuTrigger>
                                                                            <DropdownMenuContent align="end" className="rounded-xl">
                                                                                <DropdownMenuItem onClick={() => setViewMeeting(meeting)} className="gap-2 uppercase py-3" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}><ExternalLink className="h-3.5 w-3.5" /> View</DropdownMenuItem>
                                                                                {isSelfCreated && (
                                                                                    <>
                                                                                        <DropdownMenuItem onClick={() => openEditDialog(meeting)} className="gap-2 uppercase py-3" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "14px", fontWeight: "bold" }}><Edit2 className="h-3.5 w-3.5" /> Edit</DropdownMenuItem>
                                                                                        <DropdownMenuItem onClick={() => handleDeleteMeeting(meeting)} className="gap-2 font-bold text-xs uppercase py-3 text-destructive"><Trash2 className="h-3.5 w-3.5" /> Delete</DropdownMenuItem>
                                                                                    </>
                                                                                )}
                                                                            </DropdownMenuContent>
                                                                        </DropdownMenu>
                                                                    </div>
                                                                    <CardTitle className="text-xl font-black mb-2 break-words min-w-0 line-clamp-2 leading-snug">{meeting.title}</CardTitle>
                                                                    <CardDescription className="line-clamp-2 text-sm break-words min-w-0">{meeting.description}</CardDescription>
                                                                </CardHeader>
                                                                <CardContent className="p-8 pt-0 space-y-6 min-w-0">
                                                                    <div className="space-y-3">
                                                                        <div className="flex items-center gap-3 text-slate-600"><Calendar className="h-4 w-4" /><span className="text-xs font-black uppercase">{meeting.start_time ? formatInstantInIST(meeting.start_time, 'EEEE, MMM do', 'TBD', { assumeNaiveIST: true }) : 'TBD'}</span></div>
                                                                        <div className="flex items-center gap-3 text-slate-600"><Clock className="h-4 w-4" /><span className="text-xs font-black">{meeting.start_time ? formatInstantInIST(meeting.start_time, 'hh:mm a', '--:--', { assumeNaiveIST: true }) : '--:--'} - {meeting.end_time ? formatInstantInIST(meeting.end_time, 'hh:mm a', '--:--', { assumeNaiveIST: true }) : '--:--'}</span></div>
                                                                        {meeting.type === 'team' && meeting.team_name && (<div className="flex items-center gap-3 text-rose-600"><Users2 className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "12px", fontWeight: "bold" }}>{meeting.team_name}</span></div>)}
                                                                        {meeting.type === 'project' && meeting.project_name && (<div className="flex items-center gap-3 text-emerald-600"><Briefcase className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", fontSize: "12px", fontWeight: "bold" }}>{meeting.project_name}</span></div>)}
                                                                        {meeting.type === 'one-to-one' && meeting.created_by_name && (<div className="flex items-center gap-3" style={{ color: "#000000" }}><Users className="h-4 w-4" /><span className="uppercase" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", fontSize: "12px", fontWeight: "bold" }}>{meeting.created_by_name}</span></div>)}
                                                                    </div>
                                                                    <div className="pt-6 border-t flex items-center justify-between">
                                                                        <div className="flex -space-x-3">{meeting.participants?.slice(0, 3).map((p, i) => <div key={i} className="h-10 w-10 rounded-2xl border-4 border-white bg-slate-100 flex items-center justify-center font-bold text-xs" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif", color: "#000000", backgroundColor: "#F1F5F9" }}>{((p.user_name || p.name || "?")[0] || "?").toUpperCase()}</div>)}</div>
                                                                        {(parseISTInstant(meeting.end_time, { assumeNaiveIST: true })?.getTime() ?? Infinity) < getSyncedNowMs() ? (
                                                                            <Button disabled className="rounded-2xl bg-slate-200 text-slate-500 font-black text-[10px] uppercase px-6 h-11 cursor-not-allowed">Expired</Button>
                                                                        ) : (
                                                                            <Button asChild className="rounded-2xl bg-slate-900 hover:bg-blue-600 text-white font-black text-[10px] uppercase px-6 h-11">
                                                                                <a href={meeting.meeting_url} target="_blank" rel="noopener noreferrer">Join Meeting <ExternalLink className="ml-2 h-3.5 w-3.5" /></a>
                                                                            </Button>
                                                                        )}
                                                                    </div>
                                                                </CardContent>
                                                            </Card>
                                                        );
                                                    })}
                                                </div>
                                                <PaginationBar page={currentPage} total={totalPages} onChange={setCurrentPage} />
                                            </>
                                        )}
                                    </div>
                                )}
                            </TabsContent>
                        </Tabs>
                    </div>
                </div>

                {/* View Meeting Dialog */}
                <Dialog open={!!viewMeeting} onOpenChange={(open) => { if (!open) setViewMeeting(null); }}>
                    <DialogContent className="w-[calc(100%-2rem)] sm:w-full sm:max-w-[540px] max-h-[90vh] rounded-[2rem] border-none shadow-2xl p-0 flex flex-col overflow-hidden min-w-0">
                        <DialogHeader className="pr-12 min-w-0 shrink-0">
                            <DialogTitle className="text-xl font-black uppercase tracking-tighter !text-slate-900 [overflow-wrap:anywhere] min-w-0">Meeting Details</DialogTitle>
                            <DialogDescription className="!text-slate-700 font-semibold opacity-90 uppercase text-[10px] tracking-widest mt-1">Full meeting information</DialogDescription>
                        </DialogHeader>
                        {viewMeeting && (
                            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto max-h-[calc(90vh-140px)] custom-scrollbar min-w-0 w-full">
                                <div className="flex items-center gap-3 min-w-0">
                                    <Badge className={`rounded-full px-4 py-1 shrink-0 ${getBadgeColor(viewMeeting.type)}`} style={{ fontSize: "12px", fontWeight: "bold" }}>
                                        {getDisplayName(viewMeeting.type)}
                                    </Badge>
                                </div>
                                <div className="min-w-0 w-full">
                                    <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Title</p>
                                    <p className="font-bold text-base text-slate-900 break-words leading-snug min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>
                                        {viewMeeting.title}
                                    </p>
                                </div>
                                {viewMeeting.description && (
                                    <div className="min-w-0 w-full">
                                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Agenda</p>
                                        <p className="text-sm text-slate-700 [overflow-wrap:anywhere] whitespace-pre-wrap leading-relaxed min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>
                                            {viewMeeting.description}
                                        </p>
                                    </div>
                                )}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 min-w-0 w-full p-3 sm:p-3.5 bg-slate-50/80 dark:bg-slate-800/40 rounded-2xl border border-slate-100 dark:border-slate-800">
                                    <div className="min-w-0">
                                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Start Time</p>
                                        <p className="font-bold text-sm text-slate-800 dark:text-slate-200 break-words min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>
                                            {viewMeeting.start_time ? formatInstantInIST(viewMeeting.start_time, 'MMM do, yyyy hh:mm a', 'TBD', { assumeNaiveIST: true }) : 'TBD'}
                                        </p>
                                    </div>
                                    <div className="min-w-0">
                                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">End Time</p>
                                        <p className="font-bold text-sm text-slate-800 dark:text-slate-200 [overflow-wrap:anywhere] min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>
                                            {viewMeeting.end_time ? formatInstantInIST(viewMeeting.end_time, 'MMM do, yyyy hh:mm a', 'TBD', { assumeNaiveIST: true }) : 'TBD'}
                                        </p>
                                    </div>
                                </div>
                                {(() => {
                                    const hasReminderField =
                                        (Object.prototype.hasOwnProperty.call(viewMeeting, 'reminder_minutes') && viewMeeting.reminder_minutes !== undefined) ||
                                        (Object.prototype.hasOwnProperty.call(viewMeeting, 'reminderMinutes') && viewMeeting.reminderMinutes !== undefined);
                                    if (!hasReminderField) return null;
                                    const normalizedMinutes = normalizeMeetingReminderMinutes(
                                        viewMeeting.reminder_minutes ?? viewMeeting.reminderMinutes,
                                    );
                                    const normalizedSentAt = normalizeMeetingReminderSentAt(
                                        viewMeeting.reminder_sent_at ?? viewMeeting.reminderSentAt,
                                    );
                                    return (
                                        <div className="min-w-0 w-full">
                                            <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Reminder</p>
                                            <p className="inline-flex items-center gap-1.5 font-bold text-sm text-slate-900 dark:text-slate-100 min-w-0">
                                                <BellRing className={`h-4 w-4 shrink-0 ${normalizedMinutes !== null ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'}`} />
                                                <span>{normalizedMinutes !== null ? formatReminderDurationLabel(normalizedMinutes) : 'No Reminder'}</span>
                                            </p>
                                            {normalizedSentAt && (
                                                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 mt-0.5">
                                                    Reminder sent: {formatInstantInIST(normalizedSentAt, 'dd MMM yyyy, hh:mm a', '', { assumeNaiveIST: true })} IST
                                                </p>
                                            )}
                                        </div>
                                    );
                                })()}
                                <div className="min-w-0 w-full">
                                    <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Created By</p>
                                    <p className="font-bold text-sm text-slate-900 dark:text-slate-100 break-words min-w-0" style={{ fontFamily: "Inter, system-ui, -apple-system, sans-serif" }}>
                                        {viewMeeting.created_by_name || 'Unknown'}
                                    </p>
                                </div>
                                {viewMeeting.meeting_url && (
                                    <div className="min-w-0 w-full">
                                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-1">Meeting URL</p>
                                        <a
                                            href={viewMeeting.meeting_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-block text-blue-600 hover:text-blue-700 font-bold text-sm underline break-all [overflow-wrap:anywhere] max-w-full"
                                        >
                                            {viewMeeting.meeting_url}
                                        </a>
                                    </div>
                                )}
                                {viewMeeting.participants && viewMeeting.participants.length > 0 && (
                                    <div className="min-w-0 w-full">
                                        <p className="text-[10px] uppercase font-black text-slate-400 tracking-widest mb-2">Participants ({viewMeeting.participants.length})</p>
                                        <div className="flex flex-wrap gap-1.5 sm:gap-2 max-w-full min-w-0">
                                            {viewMeeting.participants.map((p, i) => (
                                                <span
                                                    key={i}
                                                    className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl px-3 py-1 text-xs font-bold [overflow-wrap:anywhere] max-w-full"
                                                >
                                                    {p.user_name || p.name || 'Unknown'}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                        <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-900/50 border-t flex justify-end shrink-0 w-full">
                            <Button variant="ghost" onClick={() => setViewMeeting(null)} className="rounded-xl h-10 sm:h-11 px-6 font-bold text-xs">Close</Button>
                        </div>
                    </DialogContent>
                </Dialog>

                <style dangerouslySetInnerHTML={{ __html: `.custom-scrollbar::-webkit-scrollbar { width: 6px; } .custom-scrollbar::-webkit-scrollbar-track { background: transparent; } .custom-scrollbar::-webkit-scrollbar-thumb { background: #e2e8f0; border-radius: 10px; }` }} />
            </div>
        );
    };

    export default MeetingsPage;
