
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { storage } from '../services/storage';
import { generateTimetable, detectGridConflicts } from '../services/generator';
import { getEligibleSubjectsForClass, getMaxTeachersPerSubjectSlot, isSubjectEligibleForClass, getSubjectStream, getClassStream, getSubjectTargetClasses, computeClassesWeeklyLoadSummary, formatSubjectScopeLabel, isTeacherAssignedToSubjectInClass } from '../services/curriculum_eligibility';
import { checkTeacherBusyAtSlot, extractUniqueCellTeacherIds, findTimetableClashes, validateAutomatedSwap } from '../services/clashDetection';
import { evaluateManualPlacement } from '../services/manualPlacement';
import { ALL_CLASSES, ALL_SUBJECTS, DAYS, TIMETABLE_CONFIG } from '../constants';
import { LogEntry, TimetableGrid as GridType, Teacher, SwapRequest, AdminUser, AdminTier, AppNotification, Class, Subject, AppSettings, ChatMessage, Conflict, Availability, OptimizationGoal, DistributionMode, ReasoningReport, Room, TeacherAbsence, AuditLogEntry, AcademicLevel, SlotBudgetInfo, AIFixSuggestion, TimetableMetadata, ClassCompletionStatus, ClassAuditReport, ClassSubjectAudit, ReleaseRecord, JambConfig, JambSubject, JambAssignment } from '../types';
import { buildBellSchedule } from '../services/bellSchedule';
import { buildPersonalTeacherTimetable } from '../services/teacherDashboardUtils';
import { DEFAULT_JAMB_CONFIG, projectJambOntoClassGrid } from '../services/jamb';
import { LATEST_RELEASE } from '../services/versioning';
import { auditTimetableSchedule, suggestConflictFix, analyzeTimetableLightningFast } from '../services/ai';
import { TimetableGrid } from './TimetableGrid';
import { ClassSelectMenu } from './ClassSelectMenu';
import { ManualTimetableBuilder } from './ManualTimetableBuilder';
import { JambManagementView } from './JambManagementView';
import { UserGuide } from './UserGuide';
import { LogViewer } from './LogViewer';
import { AboutUsModal } from './AboutUsModal';
import { WhatsNewModal } from './WhatsNewModal';
import { VersionHistoryModal } from './VersionHistoryModal';
import { SystemHealthPanel } from './SystemHealthPanel';
import { ConflictAnalyticsView } from './ConflictAnalyticsView';
import { ThemeToggle } from './ThemeToggle';
import { useThemeMode } from '../services/themeMode';
import { generatePDF, generateExcelWorkbook, generateMasterPDFBooklet, generateMasterTeacherPDFBooklet, generateAllClassesCSV, generateAllTeachersCSV, generateEntityCSV } from '../services/export_utils';
import { exportTimetableElementAsPng } from '../services/imageExport';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell, PieChart, Pie, Legend } from 'recharts';
import * as XLSX from 'xlsx';
import html2canvas from 'html2canvas';
import { 
  Home, Layout, Users, BookOpen, Layers, Briefcase, 
  ShieldCheck, FileText, Settings, LogOut, 
  Bell, ChevronDown, ChevronRight, Plus, Search, Filter, 
  Play, Save, AlertTriangle, Printer, Download, 
  RotateCcw, Trash2, CheckCircle, X, Edit, Lock, Eye, EyeOff, Key,
  Calendar, Loader2, BarChart2, Zap, MessageSquare, Flag, CheckCheck, Trash, MoreHorizontal, ArrowRight, Grid, Monitor, Sliders, Activity,
  School, CalendarClock, Cpu, AlertOctagon, CalendarRange, Menu, ThumbsUp, ThumbsDown, Inbox, Info, Pencil, ArrowLeft, Terminal, Image,
  ToggleLeft, ToggleRight, Power, RefreshCw, Database, Book, Mail, Phone, GraduationCap, Clock, CreditCard, Sparkles, Palette, MapPin,
  TrendingUp, UserX, Upload, ClipboardList, BarChart3, Moon, Sun, KeyRound, CheckCircle2,
  ShieldAlert, Shuffle, Sunrise
} from 'lucide-react';

interface Props {
  onLogout: () => void;
}

// --- THEME CONFIGURATION ---
const THEME_CONFIG = {
  SUPER_ADMIN: {
    sidebarBg: 'bg-gradient-to-b from-[#0b132b] via-[#0f172a] to-[#0a1124]',
    sidebarText: 'text-slate-300',
    sidebarHover: 'hover:bg-white/10 hover:text-white',
    activeItem: 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-600/25',
    accentColor: 'text-blue-600',
    buttonBg: 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700',
    lightBg: 'bg-blue-50',
    badgeBg: 'bg-gradient-to-r from-blue-600 to-indigo-600',
    label: 'Super Admin'
  },
  ACADEMIC_ADMIN: {
    sidebarBg: 'bg-gradient-to-b from-[#053b2e] to-[#064e3b]',
    sidebarText: 'text-emerald-200',
    sidebarHover: 'hover:bg-white/10 hover:text-white',
    activeItem: 'bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-sm',
    accentColor: 'text-emerald-600',
    buttonBg: 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700',
    lightBg: 'bg-emerald-50',
    badgeBg: 'bg-gradient-to-r from-emerald-600 to-teal-600',
    label: 'Academic Admin'
  },
  DEPT_ADMIN: {
    sidebarBg: 'bg-gradient-to-b from-[#361006] to-[#431407]',
    sidebarText: 'text-orange-200',
    sidebarHover: 'hover:bg-white/10 hover:text-white',
    activeItem: 'bg-gradient-to-r from-orange-500 to-amber-500 text-white shadow-sm',
    accentColor: 'text-orange-600',
    buttonBg: 'bg-gradient-to-r from-orange-600 to-amber-600 hover:from-orange-700 hover:to-amber-700',
    lightBg: 'bg-orange-50',
    badgeBg: 'bg-gradient-to-r from-orange-600 to-amber-600',
    label: 'Department Admin'
  },
  SUPPORT_ADMIN: {
    sidebarBg: 'bg-gradient-to-b from-[#1e293b] to-[#334155]',
    sidebarText: 'text-slate-300',
    sidebarHover: 'hover:bg-white/10 hover:text-white',
    activeItem: 'bg-white/20 text-white shadow-sm',
    accentColor: 'text-slate-600',
    buttonBg: 'bg-slate-600 hover:bg-slate-700',
    lightBg: 'bg-slate-50',
    badgeBg: 'bg-slate-600',
    label: 'Support Admin'
  }
};

const MENU_ITEMS = [
  { id: 'DASHBOARD', label: 'Dashboard', icon: Home },
  { id: 'CLASSES', label: 'Classes', icon: Grid },
  { id: 'SUBJECTS', label: 'Curriculum', icon: BookOpen },
  { id: 'TEACHERS', label: 'Faculty', icon: Users },
  { id: 'TIMETABLE', label: 'Master Schedule', icon: Calendar },
  { id: 'JAMB', label: 'JAMB Lessons', icon: GraduationCap },
  { id: 'CONFLICT_ANALYTICS', label: 'Conflict Analytics', icon: BarChart3 },
  { id: 'REQUESTS', label: 'Requests', icon: RotateCcw },
  { id: 'ABSENCES', label: 'Absences & Subs', icon: UserX },
  { id: 'INBOX', label: 'Inbox', icon: Inbox },
  { id: 'AUDIT', label: 'Audit Trail', icon: ClipboardList },
  { id: 'SETTINGS', label: 'Settings', icon: Settings },
  { id: 'ADMINS', label: 'Admins', icon: ShieldCheck },
  { id: 'MANUAL', label: 'User Guide', icon: Book },
  { id: 'ABOUT', label: 'About Pentric', icon: Sparkles },
  { id: 'REPORTS', label: 'Logs & Reports', icon: FileText },
];

const NAV_GROUPS: { id: string; label: string; icon: any; itemIds: string[] }[] = [
  {
    id: 'SCHOOL_MANAGEMENT',
    label: 'School Management',
    icon: School,
    itemIds: ['CLASSES', 'SUBJECTS', 'TEACHERS']
  },
  {
    id: 'TIMETABLE_OPERATIONS',
    label: 'Timetable',
    icon: Calendar,
    itemIds: ['TIMETABLE', 'JAMB', 'CONFLICT_ANALYTICS', 'REQUESTS', 'ABSENCES']
  },
  {
    id: 'COMMUNICATIONS',
    label: 'Communications',
    icon: Inbox,
    itemIds: ['INBOX', 'AUDIT']
  },
  {
    id: 'SYSTEM_SETTINGS',
    label: 'Settings & System',
    icon: Settings,
    itemIds: ['SETTINGS', 'ADMINS', 'MANUAL', 'ABOUT', 'REPORTS']
  }
];

export const AdminDashboard: React.FC<Props> = ({ onLogout }) => {
  const { isDark } = useThemeMode();
  // Session & User State
  const [currentUser, setCurrentUser] = useState<AdminUser | null>(null);
  const [activeView, setActiveView] = useState('DASHBOARD');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [showAboutUsModal, setShowAboutUsModal] = useState(false);
  const [pendingWhatsNewRelease, setPendingWhatsNewRelease] = useState<ReleaseRecord | null>(null);
  const [whatsNewPreviewRelease, setWhatsNewPreviewRelease] = useState<ReleaseRecord | null>(null);
  const [showVersionHistoryModal, setShowVersionHistoryModal] = useState(false);

  const toggleSection = (sectionId: string) => {
    setCollapsedSections(prev => ({
      ...prev,
      [sectionId]: !prev[sectionId]
    }));
  };
  
  // Data State
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [classes, setClasses] = useState<Class[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [grid, setGrid] = useState<GridType | null>(null);
  const [draftGrid, setDraftGrid] = useState<GridType | null>(() => storage.getDraftTimetable());
  const [hasDraft, setHasDraft] = useState<boolean>(() => storage.hasUnpublishedDraft());
  const [timetableMetadata, setTimetableMetadata] = useState<TimetableMetadata>(() => storage.getTimetableMetadata());
  const [activeScheduleTab, setActiveScheduleTab] = useState<'PUBLISHED' | 'DRAFT'>('PUBLISHED');
  const [timetableCreationMode, setTimetableCreationMode] = useState<'AUTO' | 'MANUAL'>('AUTO');
  const [isPublishing, setIsPublishing] = useState<boolean>(false);
  const [publishConflict, setPublishConflict] = useState<{ currentRevisionId: number; message: string } | null>(null);
  const [requests, setRequests] = useState<SwapRequest[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [absences, setAbsences] = useState<TeacherAbsence[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditSearch, setAuditSearch] = useState('');
  const [jambConfig, setJambConfig] = useState<JambConfig>(() => storage.getJambConfig());
  const [jambSubjects, setJambSubjects] = useState<JambSubject[]>(() => storage.getJambSubjects());
  const [jambAssignments, setJambAssignments] = useState<JambAssignment[]>(() => storage.getJambAssignments());
  const [showJambOverlay, setShowJambOverlay] = useState<boolean>(true);
  
  const currentSchool = storage.getCurrentSchool() || { id: 'ota_total_academy', name: 'OTA Total Academy', code: 'OTA' };
  const devTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const handleDevTap = () => {
    const now = Date.now();
    if (now - devTapRef.current.lastAt > 1500) {
      devTapRef.current = { count: 1, lastAt: now };
    } else {
      devTapRef.current = { count: devTapRef.current.count + 1, lastAt: now };
    }
    if (devTapRef.current.count >= 5) {
      devTapRef.current = { count: 0, lastAt: 0 };
      window.dispatchEvent(new CustomEvent('open-developer-console'));
    }
  };

  const pendingTeachers = teachers.filter(t => t.isApproved === false || t.approvalStatus === 'PENDING');

  const handleApproveTeacher = async (teacherId: string) => {
    try {
      const token = storage.getAuthToken();
      const res = await fetch('/api/teachers/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          teacherId,
          action: 'APPROVE',
          adminName: currentUser?.name || 'Administrator'
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Failed to approve faculty account.', 'ALERT');
        return;
      }

      storage.applyTeacherApprovalResultInMemory(teacherId, 'APPROVE', data.teacher);
      await storage.fetchLatestFromApi(true).catch(() => {});
      setTeachers(storage.getTeachers());
      showToast('Teacher verified and approved! Imposter check cleared.', 'SUCCESS');
    } catch {
      showToast('Network error: Unable to complete faculty verification.', 'ALERT');
    }
  };

  const handleRejectTeacher = async (teacherId: string, reason?: string) => {
    try {
      const token = storage.getAuthToken();
      const res = await fetch('/api/teachers/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          teacherId,
          action: 'DELETE',
          reason: reason || 'Flagged as imposter',
          adminName: currentUser?.name || 'Administrator'
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Failed to reject faculty account.', 'ALERT');
        return;
      }

      storage.applyTeacherApprovalResultInMemory(teacherId, 'DELETE');
      await storage.fetchLatestFromApi(true).catch(() => {});
      setTeachers(storage.getTeachers());
      showToast('Flagged account removed. Imposter access denied.', 'ALERT');
    } catch {
      showToast('Network error: Unable to complete faculty rejection.', 'ALERT');
    }
  };
  
  // --- UPDATED CONFLICT STATE (Derived via useMemo to avoid re-scanning on unrelated sync events) ---
  const conflicts = useMemo<Conflict[]>(() => {
    const activeViewGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : grid;
    if (!activeViewGrid || Object.keys(activeViewGrid).length === 0) return [];
    return detectGridConflicts(activeViewGrid, classes, subjects, teachers);
  }, [activeScheduleTab, draftGrid, grid, classes, subjects, teachers]);
  const [reportTab, setReportTab] = useState<'INTER' | 'EXTRA' | 'ROOM' | 'ALL'>('INTER');
  const [conflictFixes, setConflictFixes] = useState<Record<string, string>>({});
  const [loadingFixId, setLoadingFixId] = useState<string | null>(null);

  const handleGetConflictFix = async (conflict: Conflict) => {
    setLoadingFixId(conflict.id);
    try {
      const suggestion = await suggestConflictFix(conflict, teachers, rooms);
      setConflictFixes(prev => ({ ...prev, [conflict.id]: suggestion }));
    } catch {
      showToast('Failed to fetch AI conflict suggestion', 'ALERT');
    } finally {
      setLoadingFixId(null);
    }
  };

  const handleApproveAbsence = (absenceId: string) => {
    const allAbsences = storage.getAbsences();
    const abs = allAbsences.find(a => a.id === absenceId);
    if (abs) {
      const updatedAbs = { ...abs, status: 'APPROVED' as const };
      storage.saveAbsence(updatedAbs);
      
      // Dispatch outcome notification to teacher mailbox
      storage.addNotification({
        recipientId: abs.teacherId,
        title: 'Absence Request Approved',
        message: `Your absence request for ${abs.startDate} to ${abs.endDate} has been APPROVED by Administration.`,
        details: `Reason: ${abs.reason || 'None specified'}`,
        type: 'SUCCESS',
        category: 'REQUEST'
      });

      storage.addAuditLog({
        actorName: currentUser?.name || 'Admin',
        actorRole: 'ADMIN',
        action: 'ABSENCE_APPROVE',
        details: `Approved absence request for ${abs.teacherName}`
      });
      setAbsences(storage.getAbsences());
      showToast(`Approved absence for ${abs.teacherName}`, 'SUCCESS');
    }
  };

  const handleRejectAbsence = (absenceId: string) => {
    const allAbsences = storage.getAbsences();
    const abs = allAbsences.find(a => a.id === absenceId);
    if (abs) {
      const updatedAbs = { ...abs, status: 'REJECTED' as const };
      storage.saveAbsence(updatedAbs);

      // Dispatch outcome notification to teacher mailbox
      storage.addNotification({
        recipientId: abs.teacherId,
        title: 'Absence Request Rejected',
        message: `Your absence request for ${abs.startDate} to ${abs.endDate} has been REJECTED by Administration.`,
        details: `Reason: ${abs.reason || 'None specified'}`,
        type: 'ALERT',
        category: 'REQUEST'
      });

      storage.addAuditLog({
        actorName: currentUser?.name || 'Admin',
        actorRole: 'ADMIN',
        action: 'ABSENCE_REJECT',
        details: `Rejected absence request for ${abs.teacherName}`
      });
      setAbsences(storage.getAbsences());
      showToast(`Rejected absence for ${abs.teacherName}`, 'INFO');
    }
  };

  const handleAssignSubstitute = async (classId: string, day: number, period: number, subTeacherId: string) => {
    const currentGrid = storage.getTimetable();
    if (currentGrid && currentGrid[classId]?.[day]?.[period]) {
      const slot = currentGrid[classId][day][period];
      const previousTeacherId = slot.teacherId;
      const subTeacher = teachers.find(t => t.id === subTeacherId);

      const nextGrid: GridType = {
        ...currentGrid,
        [classId]: {
          ...currentGrid[classId],
          [day]: {
            ...currentGrid[classId][day],
            [period]: {
              ...slot,
              teacherId: subTeacherId,
              teacherIds: [subTeacherId],
              isManual: true,
              isSubstitute: true
            }
          }
        }
      };

      try {
        await storage.saveTimetable(nextGrid);
      } catch (err: any) {
        showToast('Failed to persist substitution to server: ' + (err?.message || 'Error'), 'ALERT');
        return;
      }

      const classLabel = classes.find(c => c.id === classId)?.name || classId;
      const dayLabel = DAYS[day] || `Day ${day + 1}`;
      const periodLabel = bellSchedule.periods[period]?.label || `P${period + 1}`;

      // Send outcome notification to substitute teacher
      if (subTeacher) {
        storage.addNotification({
          recipientId: subTeacher.id,
          title: 'New Substitution Duty Assigned',
          message: `You have been assigned as substitute teacher covering ${classLabel} on ${dayLabel}, ${periodLabel}.`,
          details: `Substitution coverage assigned by Administration.`,
          type: 'INFO',
          category: 'REQUEST'
        });
      }

      // Send notification to replaced teacher if known
      if (previousTeacherId && previousTeacherId !== subTeacherId) {
        storage.addNotification({
          recipientId: previousTeacherId,
          title: 'Substitute Assigned for Your Class',
          message: `${subTeacher?.name || 'A substitute teacher'} has been assigned to cover your class (${classLabel}, ${dayLabel}, ${periodLabel}).`,
          details: `Substitution arranged by Administration.`,
          type: 'INFO',
          category: 'REQUEST'
        });
      }

      storage.addAuditLog({
        actorName: currentUser?.name || 'Admin',
        actorRole: 'ADMIN',
        action: 'SUBSTITUTE_ASSIGN',
        details: `Assigned ${subTeacher?.name || subTeacherId} as substitute for ${classId} Day ${day+1} Period ${period+1}`
      });
      setGrid(storage.getTimetable());
      showToast(`Assigned substitute teacher successfully`, 'SUCCESS');
    }
  };
  
  const [settings, setSettings] = useState<AppSettings>(storage.getSettings());
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Inbox
  const [inboxFilter, setInboxFilter] = useState<'ALL' | 'UNREAD' | 'ALERTS'>('ALL');
  const [expandedNotif, setExpandedNotif] = useState<string | null>(null);

  // UI State
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState(0);
  const [generationStatus, setGenerationStatus] = useState('');
  const [showCellEditModal, setShowCellEditModal] = useState<{d: number, p: number, cell: any} | null>(null);
  const [cellEditForm, setCellEditForm] = useState<{subjectId: string, teacherId: string, coTeacherId?: string, extraTeacherIds?: string[], roomId?: string}>({subjectId: '', teacherId: '', coTeacherId: '', extraTeacherIds: [], roomId: ''});
  const [modalType, setModalType] = useState<'ADMIN' | 'CLASS' | 'SUBJECT' | 'TEACHER' | null>(null);
  const [confirmSystemReset, setConfirmSystemReset] = useState(false);
  const bellSchedule = useMemo(() => buildBellSchedule(settings), [settings]);
  const [entityForm, setEntityForm] = useState<any>({});
  const [toast, setToast] = useState<{message: string, type: 'INFO'|'ALERT'|'SUCCESS'} | null>(null);
  const [unsavedSettings, setUnsavedSettings] = useState(false);
  const unsavedSettingsRef = useRef(false);
  unsavedSettingsRef.current = unsavedSettings;

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (unsavedSettingsRef.current || isGenerating || isPublishing) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isGenerating, isPublishing]);

  const [deleteModal, setDeleteModal] = useState<{type: string, id: string, name: string} | null>(null);
  const [viewTeacher, setViewTeacher] = useState<Teacher | null>(null);
  
  // Generation Reporting
  const [generationLogs, setGenerationLogs] = useState<LogEntry[]>([]);
  const [showGenReport, setShowGenReport] = useState(false);
  const [genReportTab, setGenReportTab] = useState<'AUDIT' | 'FEASIBILITY' | 'LOGS'>('AUDIT');
  const [auditClassSearch, setAuditClassSearch] = useState('');
  const [preserveManualEdits, setPreserveManualEdits] = useState(false);
  const [optimizationGoal, setOptimizationGoal] = useState<OptimizationGoal>(() => settings.defaultOptimizationGoal || 'BALANCED');
  const [distributionMode, setDistributionMode] = useState<DistributionMode>(() => settings.defaultDistributionMode || 'CORE_MORNING');
  const [reasoningReport, setReasoningReport] = useState<ReasoningReport | null>(null);
  const [aiAuditResult, setAiAuditResult] = useState<any>(null);
  const [isAuditingWithAI, setIsAuditingWithAI] = useState(false);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  
  // Curriculum Tier & AI Diagnostics State
  const [curriculumLevelTab, setCurriculumLevelTab] = useState<AcademicLevel>('JUNIOR');
  const [curriculumSeniorStreamTab, setCurriculumSeniorStreamTab] = useState<'SCIENCE' | 'BC' | 'ALL'>('SCIENCE');
  const [classFilterTab, setClassFilterTab] = useState<AcademicLevel | 'ALL'>('ALL');
  const [isAiAnalyzingTier, setIsAiAnalyzingTier] = useState(false);
  const [aiAnalysisResult, setAiAnalysisResult] = useState<{
    slotBudget: SlotBudgetInfo;
    summary: string;
    issues: string[];
    suggestions: AIFixSuggestion[];
  } | null>(null);
  const [showAiAnalysisModal, setShowAiAnalysisModal] = useState(false);
  const [applyingAiFix, setApplyingAiFix] = useState(false);

  const computedClassAudits: ClassAuditReport[] = useMemo(() => {
    if (reasoningReport?.classAudits) {
      const audits = Object.values(reasoningReport.classAudits);
      if (audits.length > 0) return audits;
    }
    const currentGrid = (activeScheduleTab === 'DRAFT' && hasDraft) ? (draftGrid || {}) : (grid || {});
    return classes.map(c => {
      const eligible = getEligibleSubjectsForClass(c, subjects);
      const reqSum = eligible.reduce((acc, s) => acc + (s.defaultPeriodCount || s.periodsPerWeek || 3), 0);
      const classGrid = (currentGrid as any)[c.id] || {};
      let scheduled = 0;
      let empty = 0;
      const subCounts: Record<string, number> = {};
      for (let d = 0; d < 5; d++) {
        for (let p = 0; p < 8; p++) {
          if (d === 4 && p >= 6) continue;
          const cell = classGrid?.[d]?.[p];
          if (!cell || !cell.subjectId || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') {
            empty++;
          } else {
            scheduled++;
            subCounts[cell.subjectId] = (subCounts[cell.subjectId] || 0) + 1;
          }
        }
      }
      const missingLessons = Math.max(0, Math.min(reqSum, 38) - scheduled);
      const subjectAudits: ClassSubjectAudit[] = eligible.map(s => {
        const target = s.defaultPeriodCount || s.periodsPerWeek || 3;
        const actual = subCounts[s.id] || 0;
        return {
          id: s.id,
          name: s.name,
          code: s.code || s.id,
          required: target,
          scheduled: actual,
          missing: Math.max(0, target - actual),
          excess: Math.max(0, actual - target)
        };
      });
      const missingSubjects = subjectAudits.filter(s => s.missing > 0);
      const excessSubjects = subjectAudits.filter(s => s.excess > 0);
      let status: ClassCompletionStatus = 'COMPLETE';
      if (reqSum > 38) status = 'IMPOSSIBLE_CONFIGURATION';
      else if (scheduled === 0 && reqSum > 0) status = 'GENERATION_FAILED';
      else if (missingLessons > 0 || empty > 0) status = 'INCOMPLETE';
      return {
        classId: c.id,
        className: c.name,
        level: c.level || c.category || 'GENERAL',
        stream: (c.stream as any) || 'GENERAL',
        status,
        requiredLessons: reqSum,
        scheduledLessons: scheduled,
        missingLessons,
        emptySlots: empty,
        subjectAudits,
        missingSubjects,
        excessSubjects,
        skippedSubjects: missingSubjects.filter(s => s.scheduled === 0),
        teacherClashes: [],
        classClashes: [],
        lockedViolations: [],
        reservedViolations: [],
        dailyLimitViolations: [],
        details: status === 'COMPLETE' ? 'Full weekly curriculum allocated (38/38 slots filled).' : `Missing ${missingLessons} lesson(s).`
      };
    });
  }, [reasoningReport, classes, subjects, activeScheduleTab, hasDraft, draftGrid, grid]);

  // Ref for Export & Dropdown
  const timetableRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const facultyExportMenuRef = useRef<HTMLDivElement>(null);
  const [showFacultyExportMenu, setShowFacultyExportMenu] = useState(false);
  const teacherModalGridRef = useRef<HTMLDivElement>(null);
  const teacherModalDownloadRef = useRef<HTMLDivElement>(null);
  const [showTeacherModalDownloadMenu, setShowTeacherModalDownloadMenu] = useState(false);
  const [isExportingTeacherPng, setIsExportingTeacherPng] = useState(false);
  const [isFirebaseConnected, setIsFirebaseConnected] = useState(false);

  // Mandatory Admin Password Change State
  const [showMandatoryPasswordModal, setShowMandatoryPasswordModal] = useState(false);
  const [dismissPasswordAdvice, setDismissPasswordAdvice] = useState(false);
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [showAdminPasswordPlain, setShowAdminPasswordPlain] = useState(false);
  const [adminPasswordError, setAdminPasswordError] = useState('');
  const [isUpdatingAdminPassword, setIsUpdatingAdminPassword] = useState(false);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setShowExportMenu(false);
      }
      if (facultyExportMenuRef.current && !facultyExportMenuRef.current.contains(event.target as Node)) {
        setShowFacultyExportMenu(false);
      }
      if (teacherModalDownloadRef.current && !teacherModalDownloadRef.current.contains(event.target as Node)) {
        setShowTeacherModalDownloadMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const runLightningAIAnalysis = async (levelToAnalyze: AcademicLevel = curriculumLevelTab) => {
    setIsAiAnalyzingTier(true);
    try {
      const levelClassesAll = classes.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === levelToAnalyze);
      const scopedClasses = levelToAnalyze === 'SENIOR' && curriculumSeniorStreamTab !== 'ALL'
        ? levelClassesAll.filter(c => getClassStream(c) === curriculumSeniorStreamTab)
        : levelClassesAll;
      const levelSubjects = subjects.filter(s => {
        const subLevel: AcademicLevel = s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
        if (subLevel !== levelToAnalyze) return false;
        if (scopedClasses.length > 0) {
          return scopedClasses.some(c => isSubjectEligibleForClass(s, c));
        }
        return true;
      });
      const totalSlots = TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;
      
      const result = await analyzeTimetableLightningFast(levelToAnalyze, levelSubjects, scopedClasses, teachers, totalSlots);
      setAiAnalysisResult(result);
      setShowAiAnalysisModal(true);
      showToast('⚡ AI Analysis Complete in lightning speed', 'SUCCESS');
    } catch (e) {
      showToast('AI analysis encountered an issue', 'ALERT');
    } finally {
      setIsAiAnalyzingTier(false);
    }
  };

  const handleApplyAIFix = async (suggestion: AIFixSuggestion) => {
    if (!suggestion.autoFixPayload?.subjectAdjustments) {
      showToast('No automated fix payload available for this suggestion', 'INFO');
      return;
    }
    setApplyingAiFix(true);
    try {
      const adjustments = suggestion.autoFixPayload.subjectAdjustments;
      const allSubjects = storage.getSubjects();
      const updatedSubjects: Subject[] = [];

      adjustments.forEach(adj => {
        const sub = allSubjects.find(s => s.id === adj.subjectId);
        if (sub) {
          updatedSubjects.push({
            ...sub,
            defaultPeriodCount: adj.newPeriodCount,
            periodsPerWeek: adj.newPeriodCount
          });
        }
      });

      if (updatedSubjects.length > 0) {
        await storage.saveSubjects(updatedSubjects);
      }
      
      loadData();
      showToast(`⚡ AI Fix Applied! Rebalanced ${updatedSubjects.length} subjects to fit timetable spaces perfectly.`, 'SUCCESS');
      setShowAiAnalysisModal(false);
    } catch (e) {
      showToast('Failed to apply AI fix', 'ALERT');
    } finally {
      setApplyingAiFix(false);
    }
  };

  useEffect(() => {
    storage.fetchLatestFromApi(true).catch(() => {});
    loadData();
    const unsubStorage = storage.subscribe(loadData);
    const unsubConn = storage.subscribeConnectionStatus((connected) => {
      setIsFirebaseConnected(connected);
    });
    storage
      .fetchWhatsNew()
      .then((res) => {
        if (res?.latestPendingRelease) {
          setPendingWhatsNewRelease(res.latestPendingRelease);
        }
      })
      .catch(() => {});
    return () => { unsubStorage(); unsubConn(); };
  }, []);

  // Presence Tracking & Active Session Heartbeat
  useEffect(() => {
    const adminId = storage.getLoggedInAdminId();
    if (adminId) {
      storage.updateAdminPresence(adminId);
      const sendHeartbeat = async () => {
        if (typeof document !== 'undefined' && document.hidden) return;
        const token = storage.getAuthToken();
        if (!token) return;
        try {
          const res = await fetch('/api/auth/admin-heartbeat', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ adminId })
          });
          if (res.ok) {
            const data = await res.json();
            if (data && data.active === false) {
              showToast(`Session terminated: another admin (${data.currentAdmin || 'Admin'}) is active.`, 'ALERT');
              onLogout();
            }
          }
        } catch (e) {}
      };
      sendHeartbeat();
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        storage.updateAdminPresence(adminId);
        sendHeartbeat();
      }, 12000); // Ping heartbeat every 12s (server session timeout is 20s)
      const onVisibilityChange = () => {
        if (!document.hidden) {
          storage.updateAdminPresence(adminId);
          sendHeartbeat();
        }
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      return () => {
        clearInterval(interval);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
      };
    }
  }, []);

  const handleAdminSignOut = async () => {
    const adminId = storage.getLoggedInAdminId();
    const token = storage.getAuthToken();
    if (adminId && token) {
      try {
        await fetch('/api/auth/admin-logout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({ adminId })
        });
      } catch {}
    }
    onLogout();
  };

  useEffect(() => {
    if (classes && classes.length > 0 && !selectedClassId) {
        if (currentUser?.tier === 'DEPT_ADMIN' && currentUser.department) {
            const deptClass = classes.find(c => c && c.category === currentUser.department);
            if (deptClass?.id) setSelectedClassId(deptClass.id);
            else if (classes[0]?.id) setSelectedClassId(classes[0].id);
        } else if (classes[0]?.id) {
            setSelectedClassId(classes[0].id);
        }
    }
  }, [classes, currentUser, selectedClassId]);

  useEffect(() => {
      // Role-based redirect
      if (currentUser?.tier === 'SUPPORT_ADMIN' && activeView === 'DASHBOARD') {
          setActiveView('TIMETABLE');
      }
      if (activeView === 'TEACHERS') {
          setTeachers(storage.getTeachers());
          storage.fetchLatestFromApi(true).then(() => {
              setTeachers(storage.getTeachers());
          });
      }
  }, [currentUser, activeView]);

  const lastLoadStoreVersionRef = useRef<number>(-1);
  const loadedKeyVersionsRef = useRef<Record<string, number>>({});

  const loadData = () => {
    const storeVer = storage.getStoreVersion();
    if (lastLoadStoreVersionRef.current === storeVer) return;
    lastLoadStoreVersionRef.current = storeVer;

    const prev = loadedKeyVersionsRef.current;
    const K = storage.KEYS;
    const adminId = storage.getLoggedInAdminId();

    const vAdmins = storage.getKeyVersion(K.ADMINS);
    if (prev[K.ADMINS] !== vAdmins) {
      prev[K.ADMINS] = vAdmins;
      const allAdmins = storage.getAdmins();
      const me = allAdmins.find(a => a.id === adminId);
      if (!me) { onLogout(); return; }
      setCurrentUser(me);
      setAdmins(allAdmins);
    }

    const vTeachers = storage.getKeyVersion(K.TEACHERS);
    if (prev[K.TEACHERS] !== vTeachers) {
      prev[K.TEACHERS] = vTeachers;
      setTeachers(storage.getTeachers());
    }

    const vClasses = storage.getKeyVersion(K.CLASSES);
    if (prev[K.CLASSES] !== vClasses) {
      prev[K.CLASSES] = vClasses;
      setClasses(storage.getClasses());
    }

    const vSubjects = storage.getKeyVersion(K.SUBJECTS);
    if (prev[K.SUBJECTS] !== vSubjects) {
      prev[K.SUBJECTS] = vSubjects;
      setSubjects(storage.getSubjects());
    }

    const vRooms = storage.getKeyVersion(K.ROOMS);
    if (prev[K.ROOMS] !== vRooms) {
      prev[K.ROOMS] = vRooms;
      setRooms(storage.getRooms());
    }

    const vNotifications = storage.getKeyVersion(K.NOTIFICATIONS);
    if (prev[K.NOTIFICATIONS] !== vNotifications) {
      prev[K.NOTIFICATIONS] = vNotifications;
      setNotifications(storage.getNotifications('ADMIN'));
    }

    const vTimetable = storage.getKeyVersion(K.TIMETABLE);
    if (prev[K.TIMETABLE] !== vTimetable) {
      prev[K.TIMETABLE] = vTimetable;
      setGrid(storage.getTimetable());
    }

    const vDraft = storage.getKeyVersion(K.TIMETABLE_DRAFT);
    if (prev[K.TIMETABLE_DRAFT] !== vDraft) {
      prev[K.TIMETABLE_DRAFT] = vDraft;
      const currentDraft = storage.getDraftTimetable();
      setDraftGrid(currentDraft);
      setHasDraft(!!currentDraft && Object.keys(currentDraft).length > 0);
    }

    const vMeta = storage.getKeyVersion(K.TIMETABLE_METADATA);
    if (prev[K.TIMETABLE_METADATA] !== vMeta) {
      prev[K.TIMETABLE_METADATA] = vMeta;
      setTimetableMetadata(storage.getTimetableMetadata());
    }

    const vRequests = storage.getKeyVersion(K.REQUESTS);
    if (prev[K.REQUESTS] !== vRequests) {
      prev[K.REQUESTS] = vRequests;
      setRequests(storage.getRequests());
    }

    const vAbsences = storage.getKeyVersion(K.ABSENCES);
    if (prev[K.ABSENCES] !== vAbsences) {
      prev[K.ABSENCES] = vAbsences;
      setAbsences(storage.getAbsences());
    }

    const vAudit = storage.getKeyVersion(K.AUDIT_LOGS);
    if (prev[K.AUDIT_LOGS] !== vAudit) {
      prev[K.AUDIT_LOGS] = vAudit;
      setAuditLogs(storage.getAuditLogs());
    }

    const vSettings = storage.getKeyVersion(K.SETTINGS);
    if (!unsavedSettingsRef.current && prev[K.SETTINGS] !== vSettings) {
      prev[K.SETTINGS] = vSettings;
      const latestSettings = storage.getSettings();
      setSettings(latestSettings);
      if (!isGenerating) {
        setOptimizationGoal(latestSettings.defaultOptimizationGoal || 'BALANCED');
        setDistributionMode(latestSettings.defaultDistributionMode || 'CORE_MORNING');
      }
    }

    const vChat = storage.getKeyVersion(K.CHAT);
    if (prev[K.CHAT] !== vChat) {
      prev[K.CHAT] = vChat;
      setChatMessages(storage.getChatMessages());
    }

    const vJambConfig = storage.getKeyVersion(K.JAMB_CONFIG);
    if (prev[K.JAMB_CONFIG] !== vJambConfig) {
      prev[K.JAMB_CONFIG] = vJambConfig;
      setJambConfig(storage.getJambConfig());
    }

    const vJambSubjects = storage.getKeyVersion(K.JAMB_SUBJECTS);
    if (prev[K.JAMB_SUBJECTS] !== vJambSubjects) {
      prev[K.JAMB_SUBJECTS] = vJambSubjects;
      setJambSubjects(storage.getJambSubjects());
    }

    const vJambAssignments = storage.getKeyVersion(K.JAMB_ASSIGNMENTS);
    if (prev[K.JAMB_ASSIGNMENTS] !== vJambAssignments) {
      prev[K.JAMB_ASSIGNMENTS] = vJambAssignments;
      setJambAssignments(storage.getJambAssignments());
    }
  };

  const handleSaveMandatoryPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) return;
    setAdminPasswordError('');

    if (newAdminPassword.length < 8) {
      setAdminPasswordError('Password must be at least 8 characters long.');
      return;
    }
    if (newAdminPassword === 'admin123') {
      setAdminPasswordError('New password cannot reuse a weak default password.');
      return;
    }
    if (newAdminPassword !== confirmAdminPassword) {
      setAdminPasswordError('Passwords do not match. Please re-enter.');
      return;
    }

    setIsUpdatingAdminPassword(true);
    try {
      const res = await storage.changeAdminPassword(currentUser.id, newAdminPassword);
      if (!res.success) {
        setAdminPasswordError(res.error || 'Failed to update administrator password.');
        return;
      }

      setCurrentUser(prev => prev ? { ...prev, mustChangePassword: false, password: '***' } : null);
      setShowMandatoryPasswordModal(false);
      setNewAdminPassword('');
      setConfirmAdminPassword('');
      showToast('Admin password hardened successfully! Access secured.', 'SUCCESS');
    } catch (err: any) {
      setAdminPasswordError(err?.message || 'Error updating password.');
    } finally {
      setIsUpdatingAdminPassword(false);
    }
  };

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string, type: 'INFO'|'ALERT'|'SUCCESS') => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ message, type });
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        setToast(null);
      }, 3000);
  }, []);

  const runAIAudit = async () => {
    if (!grid) {
      showToast('No active timetable schedule to audit', 'INFO');
      return;
    }
    setIsAuditingWithAI(true);
    try {
      const result = await auditTimetableSchedule(grid, teachers, classes, subjects, conflicts);
      setAiAuditResult(result);
      showToast('AI Schedule Audit completed', 'SUCCESS');
    } catch (e) {
      showToast('AI Audit encountered an issue', 'ALERT');
    } finally {
      setIsAuditingWithAI(false);
    }
  };

  const handleGenerate = async () => {
      if (isGenerating) {
          showToast('Generation already in progress by another admin', 'ALERT');
          return;
      }
      if (!classes || classes.length === 0) {
          showToast('Cannot generate timetable: No classes are configured.', 'ALERT');
          return;
      }
      if (!subjects || subjects.length === 0) {
          showToast('Cannot generate timetable: No subjects are configured.', 'ALERT');
          return;
      }
      setIsGenerating(true);
      setGenerationProgress(5);
      setGenerationStatus(distributionMode === 'EVEN_RANDOM' ? 'Initializing Even Random Distribution Engine...' : 'Initializing Core Morning Constraint Solver...');
      
      try {
          // Allow UI to render the loading state before intensive computation
          await new Promise(r => setTimeout(r, 400));
          
          // Ensure freshest authoritative roster and data are loaded directly from storage
          const freshTeachers = storage.getTeachers();
          const freshClasses = classes.length > 0 ? classes : storage.getClasses();
          const freshSubjects = subjects.length > 0 ? subjects : storage.getSubjects();
          setTeachers(freshTeachers);

          const result = await generateTimetable(
            freshTeachers, 
            freshClasses, 
            freshSubjects, 
            optimizationGoal, 
            (p, log) => { 
                setGenerationProgress(p);
                setGenerationStatus(log.message);
            }, 
            {
              goal: optimizationGoal,
              forceSinglePeriods: true,
              preserveManualEdits,
              distributionMode,
              maxConsecutiveTeacherPeriods: settings.maxConsecutiveTeacherPeriods,
              maxWeeklyPeriodsPerTeacher: settings.maxWeeklyPeriodsPerTeacher,
              respectTeacherPreferences: settings.respectTeacherPreferences,
              style: {
                allowMorningDoubles: true,
                heavySubjectLimitPerDay: 2,
                scienceConsecutiveAllowed: true,
                fridayRelaxation: settings.fridayRelaxation,
              },
            },
            grid || {}, 
            (syncGrid) => {
                setDraftGrid(syncGrid);
            }
          );
          
          setGenerationLogs(result.logs);
          if (result.reasoningReport) {
              setReasoningReport(result.reasoningReport);
          }
          
          if (result.success || (result.timetable && Object.keys(result.timetable).length > 0)) {
              storage.saveDraftTimetable(result.timetable);
              setDraftGrid(result.timetable);
              setHasDraft(true);
              setActiveScheduleTab('DRAFT');
              loadData();
              if (result.success) {
                  showToast(`Draft schedule generated (${result.reasoningReport?.score || 95}/100)! Review preview and click "Publish Master Timetable" when ready.`, 'SUCCESS');
              } else {
                  showToast('Generated best available draft schedule with noted constraints. Review and publish when ready.', 'INFO');
              }
              setShowGenReport(true);
          } else {
              showToast('Could not generate schedule with current constraints', 'ALERT');
              setShowGenReport(true);
          }
      } catch (err: any) {
          console.error('Timetable generation error:', err);
          const errorMsg = err?.message || 'An unexpected error occurred during timetable generation.';
          showToast(`Generation Error: ${errorMsg}`, 'ALERT');
          setGenerationLogs(prev => [
              ...(prev || []),
              { type: 'error', message: `Generation aborted: ${errorMsg}`, timestamp: Date.now() }
          ]);
          setShowGenReport(true);
      } finally {
          setIsGenerating(false);
          setGenerationProgress(0);
          setGenerationStatus('');
      }
  };

  const handleSaveAsPNG = async () => {
      if (!timetableRef.current) {
          showToast('Timetable view not ready', 'INFO');
          return;
      }
      try {
          const clsLabel = classes.find(c => c.id === selectedClassId)?.name || selectedClassId;
          const clsName = clsLabel.replace(/[^a-zA-Z0-9_-]/g, '_');
          await exportTimetableElementAsPng({
              element: timetableRef.current,
              filename: `Timetable_${clsName}_${activeScheduleTab}_${Date.now()}.png`,
              html2canvasFn: html2canvas,
              title: `${clsLabel} Timetable`,
              subtitle: `${settings.schoolName || 'School'} • ${settings.currentSession || ''} ${settings.currentTerm || ''}`.trim(),
          });
          showToast('Schedule Saved as PNG', 'SUCCESS');
      } catch {
          showToast('Failed to export PNG', 'ALERT');
      }
  };

  const handleDownloadTeacherModalPNG = async (teacherName: string) => {
      if (!teacherModalGridRef.current) {
          showToast('Teacher timetable view not ready', 'INFO');
          return;
      }
      setIsExportingTeacherPng(true);
      try {
          const safeName = (teacherName || 'Teacher').replace(/[^a-zA-Z0-9_-]/g, '_');
          await exportTimetableElementAsPng({
              element: teacherModalGridRef.current,
              filename: `Teacher_Timetable_${safeName}_${Date.now()}.png`,
              html2canvasFn: html2canvas,
              title: `${teacherName || 'Teacher'} — Personal Timetable`,
              subtitle: `${settings.schoolName || 'School'} • ${settings.currentTerm || ''}`.trim(),
          });
          showToast('Teacher schedule saved as PNG', 'SUCCESS');
      } catch {
          showToast('Failed to export teacher schedule PNG', 'ALERT');
      } finally {
          setIsExportingTeacherPng(false);
      }
  };

  const requestDelete = (type: string, id: string, name: string) => {
      setDeleteModal({ type, id, name });
  };

  const confirmDelete = () => {
      if (!deleteModal) return;
      const { type, id } = deleteModal;
      
      if (type === 'TEACHER') {
          storage.deleteTeacher(id);
          setTeachers(prev => prev.filter(t => t.id !== id));
      }
      else if (type === 'CLASS') storage.deleteClass(id);
      else if (type === 'SUBJECT') storage.deleteSubject(id);
      else if (type === 'ADMIN') {
          if (admins.length <= 1) { showToast('Cannot delete last admin', 'ALERT'); setDeleteModal(null); return; }
          storage.deleteAdmin(id);
      }
      
      showToast('Item deleted successfully', 'SUCCESS');
      loadData();
      setDeleteModal(null);
  };

  const openEditModal = (type: 'TEACHER'|'CLASS'|'SUBJECT'|'ADMIN', item: any) => {
      setModalType(type);
      if (type === 'SUBJECT') {
          const hasSpecificClasses = Array.isArray(item?.eligibleClassIds) && item.eligibleClassIds.length > 0;
          setEntityForm({
              ...item,
              isCore: item?.isCore === false || item?.isCore === 'false' ? 'false' : 'true',
              eligibleClassIds: hasSpecificClasses ? [...item.eligibleClassIds] : undefined,
              targetScopeMode: hasSpecificClasses ? 'SPECIFIC' : 'ALL'
          });
          return;
      }
      if (type === 'TEACHER' || type === 'ADMIN') {
          setEntityForm({ ...item, password: '' });
          return;
      }
      setEntityForm({...item}); // Spread to avoid mutation
  };

  const handleEntitySave = async () => {
      const trimmedName = (entityForm.name || '').trim();
      if (!trimmedName) {
          showToast('Please enter a name before saving.', 'ALERT');
          return;
      }

      // Logic to preserve ID if editing, or create sanitized ID if adding
      const cleanBaseId = trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item';
      const id = entityForm.id || `${cleanBaseId}_${Date.now()}`;
      
      if (modalType === 'TEACHER') {
          // Preserve existing data if editing, otherwise defaults
          const existing = teachers.find(t => t.id === entityForm.id);
          const parsedMaxWeekly = parseInt(entityForm.maxPeriodsPerWeek, 10);
          const maxPeriodsPerWeek = !Number.isNaN(parsedMaxWeekly) && parsedMaxWeekly > 0
            ? Math.min(TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS, Math.max(1, parsedMaxWeekly))
            : undefined;
          const cleanPassword = typeof entityForm.password === 'string' && entityForm.password.trim()
            ? entityForm.password.trim()
            : undefined;
          if (!existing && (!cleanPassword || cleanPassword.length < 4)) {
              showToast('Please enter a password (at least 4 characters) for the new teacher.', 'ALERT');
              return;
          }
          if (existing && cleanPassword && cleanPassword.length < 4) {
              showToast('New password must be at least 4 characters long.', 'ALERT');
              return;
          }
          const randomRecovery = Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
          const teacherData: Teacher = {
              ...(existing || {
                  id, 
                  username: entityForm.username || trimmedName.toLowerCase().replace(/\s+/g, ''),
                  recoveryCode: randomRecovery,
                  isCompleted: false,
                  subjectsTaught: [],
                  assignedClasses: [],
                  availability: Array.from({ length: 5 }).reduce((acc, _, day) => {
                    acc[day] = Array.from({ length: 8 }).reduce((pAcc, _, period) => {
                      pAcc[period] = Availability.AVAILABLE;
                      return pAcc;
                    }, {} as Record<number, Availability>);
                    return acc;
                  }, {} as any) as Record<number, Record<number, Availability>>
              }),
              name: trimmedName,
              username: entityForm.username || existing?.username || trimmedName.toLowerCase().replace(/\s+/g, ''),
              maxPeriodsPerWeek,
          };
          delete (teacherData as any).password;
          await storage.saveTeacher(teacherData);
          if (cleanPassword) {
              const passRes = await storage.updateTeacherPassword(teacherData.id, cleanPassword);
              if (!passRes.ok) {
                  showToast(passRes.error || 'Teacher saved, but password could not be updated.', 'ALERT');
                  loadData();
                  return;
              }
              setModalType(null);
              setEntityForm({});
              showToast(`Saved "${teacherData.name}" and updated their password.`, 'SUCCESS');
              loadData();
              return;
          }
      }
      else if (modalType === 'CLASS') {
          const level: AcademicLevel = entityForm.level || (entityForm.category === 'JSS' || entityForm.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
          const stream = level === 'SENIOR' ? (entityForm.stream || getClassStream({ ...entityForm, name: trimmedName })) : 'GENERAL';
          storage.saveClass({ 
              id, 
              name: trimmedName, 
              category: level,
              level,
              stream,
              eligibleSubjectIds: entityForm.eligibleSubjectIds,
              assignedTeacherId: entityForm.assignedTeacherId,
              roomNumber: entityForm.roomNumber
          });
      }
      else if (modalType === 'SUBJECT') {
          const level: AcademicLevel = entityForm.level || (entityForm.category === 'JSS' || entityForm.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
          const stream = level === 'JUNIOR'
            ? 'ALL'
            : ((entityForm.stream as 'SCIENCE' | 'BC' | 'ALL') || getSubjectStream({ ...entityForm, name: trimmedName }));
          const defaultPeriodCount = Math.max(1, parseInt(entityForm.defaultPeriodCount, 10) || parseInt(entityForm.periodsPerWeek, 10) || 4);
          const maxPerDay = Math.max(1, parseInt(entityForm.maxPerDay, 10) || (defaultPeriodCount >= 5 && (entityForm.isCore === 'true' || entityForm.isCore === true) ? 2 : 1));
          const isSpecificMode = entityForm.targetScopeMode === 'SPECIFIC';
          const levelClassIds = new Set(
            classes
              .filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === level)
              .map(c => c.id)
          );
          const scopedClassIds = isSpecificMode && Array.isArray(entityForm.eligibleClassIds)
            ? entityForm.eligibleClassIds.filter((cid: string) => levelClassIds.has(cid))
            : undefined;

          if (isSpecificMode && (!scopedClassIds || scopedClassIds.length === 0)) {
              showToast('Please select at least one target class, or choose All matching classes.', 'ALERT');
              return;
          }

          const resolvedCode = (entityForm.code || trimmedName.substring(0, 4)).trim().toUpperCase();
          const existingSubject = subjects.find(s => s.id === entityForm.id);
          const detectedMaxTeachers = getMaxTeachersPerSubjectSlot({
              ...existingSubject,
              id,
              name: trimmedName,
              code: resolvedCode,
              allowCoTeaching: entityForm.allowCoTeaching === true || existingSubject?.allowCoTeaching === true,
          });
          const isSharedSubject = detectedMaxTeachers >= 2;

          storage.saveSubject({ 
              id, 
              name: trimmedName, 
              code: resolvedCode,
              category: level, 
              level,
              stream,
              eligibleClassIds: scopedClassIds && scopedClassIds.length > 0 ? scopedClassIds : undefined,
              isCore: entityForm.isCore === 'true' || entityForm.isCore === true,
              defaultPeriodCount,
              periodsPerWeek: defaultPeriodCount,
              maxPerDay,
              preferredTeacherId: entityForm.preferredTeacherId || undefined,
              color: entityForm.color,
              ...(isSharedSubject ? { allowCoTeaching: true, maxTeachers: detectedMaxTeachers } : {}),
          });
      }
      else if (modalType === 'ADMIN') {
          const existingAdmin = admins.find(a => a.id === entityForm.id);
          const cleanAdminPass = typeof entityForm.password === 'string' ? entityForm.password.trim() : '';
          if (!existingAdmin && cleanAdminPass.length < 8) {
              showToast('New administrator password must be at least 8 characters.', 'ALERT');
              return;
          }
          const adminData: AdminUser = {
             ...(existingAdmin || {}),
             id,
             username: entityForm.username || trimmedName.toLowerCase().replace(/\s+/g, ''),
             password: cleanAdminPass || existingAdmin?.password || '',
             name: trimmedName,
             tier: entityForm.tier || 'SUPPORT_ADMIN',
             department: entityForm.department
          };
          storage.saveAdmin(adminData);
      }
      
      setModalType(null);
      setEntityForm({});
      showToast('Saved Successfully', 'SUCCESS');
      loadData();
  };

  const handleRequestAction = (req: SwapRequest, action: 'APPROVED' | 'REJECTED') => {
      if (action === 'APPROVED' && req.type === 'AUTOMATED_SWAP' && req.requestData) {
          const swapCheck = validateAutomatedSwap(storage.getTimetable(), req.requestData, classes, teachers, subjects);
          if (!swapCheck.valid) {
              showToast(swapCheck.error || 'Swap blocked: approving this swap would create a timetable clash.', 'ALERT');
              return;
          }
      }
      const res = storage.updateRequest({ ...req, status: action }, (errMsg) => {
          showToast(errMsg, 'ALERT');
          loadData();
      });
      if (!res.applied) {
          showToast(res.error || 'Could not update request.', 'ALERT');
          return;
      }
      showToast(`Request ${action ? action.toLowerCase() : ''}`, action === 'APPROVED' ? 'SUCCESS' : 'INFO');
      loadData();
  };

  // --- SETTINGS LOGIC ---
  const handleSettingChange = (key: keyof AppSettings, value: any) => {
      setSettings(prev => ({ ...prev, [key]: value }));
      setUnsavedSettings(true);
  };

  const handleSaveSettings = () => {
      storage.saveSettings(settings);
      setOptimizationGoal(settings.defaultOptimizationGoal || 'BALANCED');
      setDistributionMode(settings.defaultDistributionMode || 'CORE_MORNING');
      setUnsavedSettings(false);
      showToast('System settings updated successfully', 'SUCCESS');
  };

  const handleSystemReset = async () => {
      setConfirmSystemReset(false);
      await storage.resetSystem();
      showToast('System Factory Reset Complete', 'ALERT');
      setTimeout(() => window.location.reload(), 1500);
  };

  // --- MANUAL EDITING & PUBLICATION LOGIC ---
  const handlePublishDraft = async (force: boolean = false) => {
    const draftToPublish = draftGrid || grid;
    if (!draftToPublish || Object.keys(draftToPublish).length === 0) {
      showToast('No timetable draft available to publish.', 'ALERT');
      return;
    }

    const publishClashReport = findTimetableClashes(draftToPublish, classes, teachers, subjects);
    if (publishClashReport.hasClashes) {
      if (draftGrid) setActiveScheduleTab('DRAFT');
      showToast(`Cannot publish: ${publishClashReport.summaryMessages[0]}`, 'ALERT');
      return;
    }

    const previousGrid = grid;
    const previousDraft = draftGrid;
    const previousTab = activeScheduleTab;
    const previousHasDraft = hasDraft;
    const currentMeta = storage.getTimetableMetadata();
    const optimisticRev = (currentMeta?.revisionId ?? 0) + 1;

    // ⚡ Instant Optimistic UI Transition (<1ms)
    setIsPublishing(true);
    setPublishConflict(null);
    setGrid(draftToPublish);
    setDraftGrid(null);
    setHasDraft(false);
    setActiveScheduleTab('PUBLISHED');
    setTimetableMetadata({
      ...currentMeta,
      revisionId: optimisticRev,
      publishedAt: Date.now(),
      publishedBy: currentUser?.name || 'Administrator',
      status: 'PUBLISHED'
    });

    try {
      const meta = await storage.publishTimetable(draftToPublish, currentUser?.name || 'Administrator', currentMeta.revisionId, force);
      setTimetableMetadata(meta);
      showToast(`Master Timetable published instantly (Revision #${meta.revisionId})!`, 'SUCCESS');
    } catch (e: any) {
      // Revert optimistic state if publication encountered an error or conflict
      setGrid(previousGrid);
      setDraftGrid(previousDraft);
      setHasDraft(previousHasDraft);
      setActiveScheduleTab(previousTab);
      setTimetableMetadata(currentMeta);

      if (e?.status === 409 || e?.message?.includes('Conflict')) {
        setPublishConflict({
          currentRevisionId: e.currentRevisionId || (timetableMetadata.revisionId + 1),
          message: e.message || 'The timetable was modified by another session.'
        });
        showToast('Revision conflict detected. You can review or overwrite to publish.', 'ALERT');
      } else {
        showToast('Failed to publish timetable: ' + (e?.message || 'Server error'), 'ALERT');
      }
    } finally {
      setIsPublishing(false);
    }
  };

  const handleDiscardDraft = () => {
    storage.discardDraftTimetable();
    setHasDraft(false);
    setDraftGrid(null);
    setActiveScheduleTab('PUBLISHED');
    loadData();
    showToast('Unpublished draft discarded. Now displaying active published schedule.', 'INFO');
  };

  const handleSaveManualDraft = useCallback((manualGrid: GridType) => {
    storage.saveDraftTimetable(manualGrid);
    setDraftGrid(manualGrid);
    setHasDraft(true);
    setActiveScheduleTab('DRAFT');
    loadData();
    showToast('Manual timetable draft saved! Click Publish when ready for faculty & students.', 'SUCCESS');
  }, [showToast]);

  const handlePublishManualGrid = useCallback(async (manualGrid: GridType) => {
    const clashReport = findTimetableClashes(manualGrid, classes, teachers, subjects);
    if (clashReport.hasClashes) {
      showToast(`Cannot publish: ${clashReport.summaryMessages[0]}`, 'ALERT');
      return;
    }

    const previousGrid = grid;
    const previousDraft = draftGrid;
    const previousTab = activeScheduleTab;
    const previousHasDraft = hasDraft;
    const currentMeta = storage.getTimetableMetadata();
    const optimisticRev = (currentMeta?.revisionId ?? 0) + 1;

    setIsPublishing(true);
    setPublishConflict(null);
    setGrid(manualGrid);
    setDraftGrid(null);
    setHasDraft(false);
    setActiveScheduleTab('PUBLISHED');
    setTimetableMetadata({
      ...currentMeta,
      revisionId: optimisticRev,
      publishedAt: Date.now(),
      publishedBy: currentUser?.name || 'Administrator',
      status: 'PUBLISHED'
    });

    try {
      const meta = await storage.publishTimetable(manualGrid, currentUser?.name || 'Administrator', currentMeta.revisionId, false);
      setTimetableMetadata(meta);
      showToast(`Manual Master Timetable published (Revision #${meta.revisionId})!`, 'SUCCESS');
    } catch (e: any) {
      setGrid(previousGrid);
      setDraftGrid(previousDraft);
      setHasDraft(previousHasDraft);
      setActiveScheduleTab(previousTab);
      setTimetableMetadata(currentMeta);
      showToast('Failed to publish manual timetable: ' + (e?.message || 'Server error'), 'ALERT');
    } finally {
      setIsPublishing(false);
    }
  }, [classes, teachers, subjects, grid, draftGrid, activeScheduleTab, hasDraft, currentUser?.name, showToast]);

  const handleCellClick = (d: number, p: number) => {
      if (!selectedClassId || currentUser?.tier === 'SUPPORT_ADMIN') return;
      const periodsCount = TIMETABLE_CONFIG.PERIODS_PER_DAY;
      // Rule 2: Friday worship — final two periods only (reserved)
      if (d === 4 && p >= periodsCount - 2) {
          showToast(`Friday final two periods (P${periodsCount - 1} & P${periodsCount}) are strictly reserved for Worship.`, 'INFO');
          return;
      }
      const targetGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : grid;
      if (showJambOverlay && jambConfig.enabled) {
          const jambAtSlot = jambAssignments.find(a => a.day === d && a.period === p && a.classIds.includes(selectedClassId));
          if (jambAtSlot) {
              setActiveView('JAMB');
              showToast('Opened JAMB Lessons so you can edit or delete this lesson.', 'INFO');
              return;
          }
      }
      const cell = targetGrid?.[selectedClassId]?.[d]?.[p];
      const existingTeachers = extractUniqueCellTeacherIds(cell);
      setShowCellEditModal({ d, p, cell });
      setCellEditForm({
          subjectId: cell?.subjectId || '',
          teacherId: existingTeachers[0] || cell?.teacherId || '',
          coTeacherId: existingTeachers[1] || '',
          extraTeacherIds: existingTeachers.slice(2),
          roomId: cell?.roomId || ''
      });
  };

  const handleSaveCell = async () => {
      if (!selectedClassId || !showCellEditModal) return;
      
      const targetGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : grid;
      const newGrid = targetGrid ? JSON.parse(JSON.stringify(targetGrid)) : {};
      const { d, p } = showCellEditModal;
      const periodsCount = TIMETABLE_CONFIG.PERIODS_PER_DAY;

      if (!newGrid[selectedClassId]) newGrid[selectedClassId] = {};
      if (!newGrid[selectedClassId][d]) newGrid[selectedClassId][d] = {};

      if (d === 4 && p >= periodsCount - 2) {
          // Preserve Friday Worship reservation
          newGrid[selectedClassId][d][p] = {
              subjectId: 'WORSHIP',
              teacherId: 'SYSTEM',
              teacherIds: ['SYSTEM'],
              isManual: true,
              classId: selectedClassId
          };
      } else if (cellEditForm.subjectId && cellEditForm.subjectId !== '') {
          const isFree = cellEditForm.subjectId === 'FREE';
          const editSubObj = subjects.find(s => s.id === cellEditForm.subjectId);
          const maxTeachersForEdit = isFree ? 1 : getMaxTeachersPerSubjectSlot(editSubObj, cellEditForm.subjectId);
          const resolvedTeacherId = isFree ? 'SYSTEM' : (cellEditForm.teacherId || 'SYSTEM');
          const resolvedCoTeacherIds: string[] = [];
          if (!isFree && maxTeachersForEdit >= 2) {
              const candidateCoIds = [cellEditForm.coTeacherId || '', ...(cellEditForm.extraTeacherIds || [])];
              for (const cid of candidateCoIds) {
                  if (cid && cid !== 'SYSTEM' && cid !== resolvedTeacherId && !resolvedCoTeacherIds.includes(cid)) {
                      resolvedCoTeacherIds.push(cid);
                  }
                  if (resolvedCoTeacherIds.length >= maxTeachersForEdit - 1) break;
              }
          }

          if (!isFree && resolvedTeacherId !== 'SYSTEM') {
              const busyCheck = checkTeacherBusyAtSlot(newGrid, resolvedTeacherId, d, p, selectedClassId, classes);
              if (busyCheck.busy) {
                  const teacherName = teachers.find(t => t.id === resolvedTeacherId)?.name || resolvedTeacherId;
                  showToast(
                      `Interclash blocked: ${teacherName} is already teaching ${busyCheck.conflictingClassNames.join(', ')} on ${DAYS[d]} P${p + 1}.`,
                      'ALERT'
                  );
                  return;
              }
          }

          for (const coTid of resolvedCoTeacherIds) {
              const coBusyCheck = checkTeacherBusyAtSlot(newGrid, coTid, d, p, selectedClassId, classes);
              if (coBusyCheck.busy) {
                  const coTeacherName = teachers.find(t => t.id === coTid)?.name || coTid;
                  showToast(
                      `Interclash blocked: Co-teacher ${coTeacherName} is already teaching ${coBusyCheck.conflictingClassNames.join(', ')} on ${DAYS[d]} P${p + 1}.`,
                      'ALERT'
                  );
                  return;
              }
          }

          const resolvedTeacherIds = resolvedCoTeacherIds.length > 0 && resolvedTeacherId !== 'SYSTEM'
              ? [resolvedTeacherId, ...resolvedCoTeacherIds]
              : resolvedCoTeacherIds.length > 0
                  ? resolvedCoTeacherIds
                  : [resolvedTeacherId];

          newGrid[selectedClassId][d][p] = {
              subjectId: cellEditForm.subjectId,
              teacherId: resolvedTeacherIds[0],
              teacherIds: resolvedTeacherIds,
              roomId: isFree ? undefined : (cellEditForm.roomId || undefined),
              isManual: true,
              classId: selectedClassId
          };

          const slotClashCheck = findTimetableClashes(
              { [selectedClassId]: { [d]: { [p]: newGrid[selectedClassId][d][p] } } },
              classes,
              teachers,
              subjects
          );
          if (slotClashCheck.hasClashes) {
              showToast(`Edit blocked: ${slotClashCheck.summaryMessages[0]}`, 'ALERT');
              return;
          }
      } else {
          newGrid[selectedClassId][d][p] = null;
      }
      
      if (activeScheduleTab === 'DRAFT') {
          storage.saveDraftTimetable(newGrid);
          setDraftGrid(newGrid);
          setHasDraft(true);
          setShowCellEditModal(null);
          showToast('Updated Slot in Draft', 'SUCCESS');
          loadData();
      } else {
          try {
              const currentMeta = storage.getTimetableMetadata();
              await storage.publishTimetable(newGrid, `Manual Edit by ${currentUser?.name}`, currentMeta.revisionId);
              setGrid(newGrid);
              setShowCellEditModal(null);
              showToast('Updated Slot and Published', 'SUCCESS');
              loadData();
          } catch (e: any) {
              showToast('Failed to save timetable edit: ' + (e?.message || 'Server error'), 'ALERT');
          }
      }
  };

  const handleMarkRead = (id: string) => { storage.markRead(id); loadData(); };
  
  // Admin Password Management State
  const [adminPassForm, setAdminPassForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [showAdminPass, setShowAdminPass] = useState({
    current: false,
    new: false,
    confirm: false
  });
  const [adminPassStatus, setAdminPassStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isUpdatingAdminPass, setIsUpdatingAdminPass] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  // Admin Reset Teacher Password State
  const [teacherPassTarget, setTeacherPassTarget] = useState<Teacher | null>(null);
  const [teacherPassForm, setTeacherPassForm] = useState({ newPassword: '', confirmPassword: '' });
  const [showTeacherPassPlain, setShowTeacherPassPlain] = useState(false);
  const [teacherPassStatus, setTeacherPassStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isUpdatingTeacherPass, setIsUpdatingTeacherPass] = useState(false);

  const handleResetTeacherPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teacherPassTarget) return;
    setTeacherPassStatus(null);
    const cleanNew = teacherPassForm.newPassword.trim();
    if (cleanNew.length < 4) {
      setTeacherPassStatus({ type: 'error', message: 'New password must be at least 4 characters long.' });
      return;
    }
    if (cleanNew !== teacherPassForm.confirmPassword.trim()) {
      setTeacherPassStatus({ type: 'error', message: 'Passwords do not match.' });
      return;
    }
    setIsUpdatingTeacherPass(true);
    try {
      const res = await storage.updateTeacherPassword(teacherPassTarget.id, cleanNew);
      if (!res.ok) {
        setTeacherPassStatus({ type: 'error', message: res.error || 'Could not update teacher password.' });
        return;
      }
      setTeacherPassStatus({ type: 'success', message: `Password updated for ${teacherPassTarget.name}. They can sign in with it now.` });
      showToast(`Password updated for ${teacherPassTarget.name}!`, 'SUCCESS');
      setTeacherPassForm({ newPassword: '', confirmPassword: '' });
      loadData();
    } finally {
      setIsUpdatingTeacherPass(false);
    }
  };

  const handleUpdateAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPassStatus(null);
    if (!adminPassForm.newPassword || adminPassForm.newPassword.length < 4) {
      setAdminPassStatus({ type: 'error', message: 'New password must be at least 4 characters long.' });
      return;
    }
    if (adminPassForm.newPassword !== adminPassForm.confirmPassword) {
      setAdminPassStatus({ type: 'error', message: 'New password and confirmation do not match.' });
      return;
    }
    setIsUpdatingAdminPass(true);
    try {
      const token = storage.getAuthToken();
      const currentAdminId = storage.getLoggedInAdminId() || '';
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          adminId: currentAdminId,
          role: 'ADMIN',
          oldPassword: adminPassForm.currentPassword,
          newPassword: adminPassForm.newPassword
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setAdminPassStatus({ type: 'error', message: data.error || 'Failed to update password.' });
        return;
      }
      storage.updateAdmin(currentAdminId, {
        password: adminPassForm.newPassword,
        mustChangePassword: false
      });
      setAdminPassStatus({ type: 'success', message: 'Administrator password updated successfully! Use your new password on next login.' });
      showToast('Administrator password updated successfully!', 'SUCCESS');
      setAdminPassForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (err: any) {
      setAdminPassStatus({ type: 'error', message: err?.message || 'Network error while updating password.' });
    } finally {
      setIsUpdatingAdminPass(false);
    }
  };

  const handleClearTeachers = async () => {
    setIsClearing(true);
    try {
      const token = storage.getAuthToken();
      await fetch('/api/teachers/clear-all', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        }
      });
      storage.clearAllTeachers();
      showToast('All teachers cleared', 'SUCCESS');
      loadData();
    } catch (error) {
      console.error("Clearing failed:", error);
      showToast("Clearing failed", "ALERT");
    } finally {
      setIsClearing(false);
    }
  };

  const handleMarkAllRead = () => {
      storage.markAllRead('ADMIN');
      loadData();
      showToast('All messages marked as read', 'SUCCESS');
  };

  if (!currentUser) return null;

  const theme = THEME_CONFIG[currentUser.tier];

  // --- FILTERED DATA FOR LISTS ---
  const getFilteredList = (type: string) => {
      const lowerSearch = (searchTerm || '').toLowerCase();
      if (type === 'TEACHERS') return teachers.filter(t => (t.name || '').toLowerCase().includes(lowerSearch));
      if (type === 'CLASSES') {
          // Dept Admins only see their department classes
          let list = classes;
          if (currentUser?.tier === 'DEPT_ADMIN' && currentUser.department) {
              list = list.filter(c => c.category === currentUser.department);
          }
          return list.filter(c => (c.name || '').toLowerCase().includes(lowerSearch));
      }
      if (type === 'SUBJECTS') return subjects.filter(s => (s.name || '').toLowerCase().includes(lowerSearch));
      if (type === 'ADMINS') return admins.filter(a => (a.name || '').toLowerCase().includes(lowerSearch));
      return [];
  };

  const filteredNotifications = notifications.filter(n => {
      if (inboxFilter === 'UNREAD') return !n.isRead;
      if (inboxFilter === 'ALERTS') return n.type === 'ALERT';
      return true;
  });

  // Helper Widgets
  const KPICard = ({ title, value, icon: Icon, color }: any) => (
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-sm border border-slate-100 dark:border-slate-800 flex items-center gap-4 hover:shadow-md transition-shadow relative overflow-hidden group">
          <div className={`p-3 rounded-xl ${color} bg-opacity-10 text-opacity-100 group-hover:scale-110 transition-transform duration-300`}>
             <Icon size={24} className={`${color.replace('bg-', 'text-')}`}/>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-400 dark:text-slate-400 uppercase tracking-wide">{title}</div>
            <div className="text-3xl font-black text-slate-800 dark:text-slate-100">{value}</div>
          </div>
          <div className={`absolute -right-6 -bottom-6 w-24 h-24 rounded-full ${color} opacity-5`}></div>
      </div>
  );

  return (
    <div className="flex h-screen bg-[#f4f6fb] dark:bg-[#050814] font-sans text-slate-900 dark:text-slate-100 overflow-hidden selection:bg-blue-100 dark:selection:bg-blue-900/60 selection:text-blue-900 dark:selection:text-blue-100 transition-colors">
        {/* MOBILE OVERLAY */}
        {isSidebarOpen && (
            <div 
                className="fixed inset-0 bg-slate-950/60 z-40 md:hidden transition-opacity"
                onClick={() => setIsSidebarOpen(false)}
            />
        )}

        {/* SIDEBAR */}
        <aside className={`fixed md:relative z-50 h-full ${isSidebarOpen ? 'translate-x-0 w-72 max-w-[85vw] pointer-events-auto visible' : '-translate-x-full w-72 max-w-[85vw] invisible pointer-events-none md:visible md:pointer-events-auto md:w-0 md:translate-x-0'} ${theme.sidebarBg} border-r border-slate-800/40 transition-all duration-300 flex flex-col shrink-0 overflow-hidden`}>
            <div className="h-20 flex items-center justify-between px-5 sm:px-6 font-bold text-xl tracking-tight text-white border-b border-white/10 shrink-0">
                <div onClick={handleDevTap} className="flex items-center min-w-0 select-none">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center mr-3 shadow-sm shadow-blue-600/30 shrink-0"><Activity size={20}/></div>
                  <div className="min-w-0">
                    <div className="leading-none text-lg font-display truncate">Pentric</div>
                    <div className="text-[10px] font-semibold text-slate-400 mt-1 uppercase tracking-wider truncate">Administration</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsSidebarOpen(false)}
                  aria-label="Close navigation menu"
                  className="md:hidden p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition shrink-0"
                >
                  <X size={18} />
                </button>
            </div>
            
            <nav className="flex-1 py-5 px-3 space-y-3 overflow-y-auto custom-scrollbar">
                {/* Standalone Top Dashboard */}
                <button 
                    onClick={() => { 
                        setActiveView('DASHBOARD'); 
                        setSearchTerm(''); 
                        if (window.innerWidth < 768) setIsSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-3.5 px-4 py-3 rounded-xl transition-all duration-200 text-sm font-bold group
                        ${activeView === 'DASHBOARD' ? theme.activeItem : `${theme.sidebarText} ${theme.sidebarHover}`}`}
                >
                    <Home size={18} className={activeView === 'DASHBOARD' ? 'text-white' : 'opacity-70 group-hover:opacity-100'} />
                    <span className="tracking-wide flex-1 text-left">Dashboard</span>
                </button>

                {/* Collapsible Groups */}
                {NAV_GROUPS.map(group => {
                    const visibleItems = group.itemIds.map(id => MENU_ITEMS.find(m => m.id === id)!).filter(item => {
                        if (!item) return false;
                        if (currentUser.tier === 'SUPPORT_ADMIN' && !['TIMETABLE','JAMB','TEACHERS','CLASSES'].includes(item.id)) return false;
                        if (currentUser.tier === 'DEPT_ADMIN' && ['ADMINS','SETTINGS','REPORTS'].includes(item.id)) return false;
                        if (currentUser.tier === 'ACADEMIC_ADMIN' && ['ADMINS','SETTINGS'].includes(item.id)) return false;
                        return true;
                    });

                    if (visibleItems.length === 0) return null;

                    const isGroupActive = visibleItems.some(i => i.id === activeView);
                    const isCollapsed = collapsedSections[group.id] && !isGroupActive;

                    return (
                        <div key={group.id} className="space-y-1">
                            <button
                                type="button"
                                onClick={() => toggleSection(group.id)}
                                className="w-full flex items-center justify-between px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 hover:text-white transition-colors group cursor-pointer"
                            >
                                <span className="flex items-center gap-2">
                                    <group.icon size={13} className="text-blue-400/80" />
                                    {group.label}
                                </span>
                                {isCollapsed ? (
                                    <ChevronRight size={13} className="text-slate-500 group-hover:text-white transition-transform" />
                                ) : (
                                    <ChevronDown size={13} className="text-slate-500 group-hover:text-white transition-transform" />
                                )}
                            </button>

                            {!isCollapsed && (
                                <div className="space-y-1 pl-1 pt-0.5 animate-in slide-in-from-top-1 duration-150">
                                    {visibleItems.map(item => (
                                        <button
                                            key={item.id}
                                            onClick={() => {
                                                if (item.id === 'ABOUT') {
                                                    setShowAboutUsModal(true);
                                                    if (window.innerWidth < 768) setIsSidebarOpen(false);
                                                    return;
                                                }
                                                setActiveView(item.id);
                                                setSearchTerm('');
                                                if (window.innerWidth < 768) setIsSidebarOpen(false);
                                            }}
                                            className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl transition-all duration-200 text-xs font-bold group
                                                ${activeView === item.id ? theme.activeItem : `${theme.sidebarText} ${theme.sidebarHover}`}`}
                                        >
                                            <item.icon size={16} className={activeView === item.id ? 'text-white' : 'opacity-70 group-hover:opacity-100'} />
                                            <span className="tracking-wide flex-1 text-left">{item.label}</span>
                                            {item.id === 'TEACHERS' && pendingTeachers.length > 0 && (
                                                <span className="bg-blue-600 text-white font-black text-[9px] px-2 py-0.5 rounded-full">
                                                    {pendingTeachers.length}
                                                </span>
                                            )}
                                            {item.id === 'INBOX' && notifications.filter(n=>!n.isRead).length > 0 && (
                                                <span className="bg-red-500 text-white text-[9px] px-2 py-0.5 rounded-full">
                                                    {notifications.filter(n=>!n.isRead).length}
                                                </span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </nav>

            <div className="p-6 border-t border-white/10 bg-black/10">
                <button onClick={handleAdminSignOut} className="flex items-center gap-3 w-full px-4 py-3 text-red-300 hover:text-white hover:bg-red-500/20 rounded-xl transition-all text-sm font-bold">
                    <LogOut size={18} /> Sign Out
                </button>
            </div>
        </aside>

        {/* MAIN */}
        <div className="flex-1 flex flex-col min-w-0 h-full relative overflow-hidden">
             <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-studio-grid transform-gpu" />
             {/* HEADER */}
             <header className="relative z-20 shrink-0 h-20 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between px-4 md:px-8 gap-3 transition-colors">
                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                    <button onClick={() => setIsSidebarOpen(!isSidebarOpen)} className="p-2.5 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors shrink-0"><Menu size={20}/></button>
                    {/* Universal Back Button */}
                    {activeView !== 'DASHBOARD' && (
                        <button onClick={() => setActiveView('DASHBOARD')} className="p-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full transition-colors text-slate-600 dark:text-slate-200 shrink-0" title="Back to Dashboard">
                            <ArrowLeft size={18}/>
                        </button>
                    )}
                    <h2 className="font-bold text-lg sm:text-xl text-slate-800 dark:text-slate-100 truncate">{activeView === 'DASHBOARD' ? 'Dashboard' : MENU_ITEMS.find(m=>m.id===activeView)?.label}</h2>
                </div>
                <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
                    <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200">
                        <span 
                            onClick={(e) => {
                                if (e.detail === 3) {
                                    window.dispatchEvent(new CustomEvent('open-developer-console'));
                                }
                            }}
                            className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 select-none cursor-default"
                            title={currentSchool.name}
                        >
                            <School size={14} className="text-blue-600 dark:text-blue-400" />
                            {currentSchool.name}
                        </span>
                    </div>
                    <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                        <span className={`w-2 h-2 rounded-full ${isFirebaseConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                        <span className={isFirebaseConnected ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}>
                            {isFirebaseConnected ? 'Synced' : 'Syncing...'}
                        </span>
                    </div>
                    <div className="flex items-center gap-3">
                        <div className="text-right hidden md:block">
                            <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{currentUser.name}</div>
                            <div className={`text-[10px] font-bold px-2 py-0.5 rounded-md inline-block mt-0.5 ${theme.badgeBg} text-white`}>{theme.label}</div>
                        </div>
                        <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full ${theme.badgeBg} flex items-center justify-center font-bold text-white border border-slate-200 dark:border-slate-700`}>
                            {currentUser.name.charAt(0)}
                        </div>
                    </div>
                    <ThemeToggle />
                </div>
            </header>

            <main className="relative z-10 flex-1 overflow-y-auto overscroll-y-contain p-3.5 sm:p-5 md:p-8 custom-scrollbar">
                
                {/* --- NON-BLOCKING PASSWORD CHANGE ADVISORY BANNER --- */}
                {currentUser?.mustChangePassword && !dismissPasswordAdvice && (
                    <div className="mb-5 rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm animate-in fade-in duration-200">
                        <div className="flex items-start gap-3 min-w-0">
                            <AlertTriangle size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                            <div className="text-xs sm:text-sm text-amber-950 dark:text-amber-100 leading-snug">
                                <span className="font-bold">Password change recommended.</span>{' '}
                                <span className="text-amber-900 dark:text-amber-200">
                                    For stronger security, we advise updating your administrator password in Admin Settings when convenient.
                                </span>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                            {activeView !== 'ADMINS' && (
                                <button
                                    type="button"
                                    onClick={() => setActiveView('ADMINS')}
                                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    Change Password
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setDismissPasswordAdvice(true)}
                                className="p-2 rounded-xl text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
                                title="Dismiss reminder"
                                aria-label="Dismiss password change reminder"
                            >
                                <X size={16} />
                            </button>
                        </div>
                    </div>
                )}

                {/* --- CLEAN EXECUTIVE ADMIN DASHBOARD --- */}
                {activeView === 'DASHBOARD' && (() => {
                    const classIdSet = new Set(classes.map(c => c.id));
                    let totalSlotsScheduled = 0;
                    if (grid) {
                        for (const cId in grid) {
                            if (cId === '_revisionId' || (classIdSet.size > 0 && !classIdSet.has(cId))) continue;
                            for (let d = 0; d < DAYS.length; d++) {
                                for (let p = 0; p < TIMETABLE_CONFIG.PERIODS_PER_DAY; p++) {
                                    const rawCell = (grid as any)[cId]?.[d]?.[p];
                                    const cell = Array.isArray(rawCell) ? rawCell[0] : rawCell;
                                    if (cell && cell.subjectId && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') {
                                        totalSlotsScheduled++;
                                    }
                                }
                            }
                        }
                    }

                    const hasPublishedGrid = Boolean(grid && Object.keys(grid).some(k => k !== '_revisionId' && (classIdSet.size === 0 || classIdSet.has(k))));
                    const isPublishedLive = hasPublishedGrid && totalSlotsScheduled > 0 && timetableMetadata.revisionId > 0 && timetableMetadata.status !== 'DRAFT';
                    const totalTargetSlots = classes.length * TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;
                    const completionPct = hasPublishedGrid && totalTargetSlots > 0
                        ? Math.min(100, Math.round((totalSlotsScheduled / totalTargetSlots) * 100))
                        : 0;
                    const liveClashReport = hasPublishedGrid
                        ? findTimetableClashes(grid, classes, teachers, subjects)
                        : { hasClashes: false, interclashes: [], extraclashMultiTeacher: [], extraclashMultiSubject: [], summaryMessages: [] };
                    const liveClashCount = liveClashReport.summaryMessages.length;

                    const pendingRequests = requests.filter(r => r.status === 'PENDING').length;
                    const onlineTeachers = teachers.filter(t => t.lastActive && Date.now() - t.lastActive < 120000).length;

                    return (
                        <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in duration-300 pb-16">
                            
                            {/* 1. Signature Executive Header */}
                            <div className="relative overflow-hidden bg-gradient-to-br from-[#0b132b] via-[#172554] to-[#1e1b4b] rounded-2xl p-5 sm:p-6 md:p-8 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-5 sm:gap-6">
                                <div className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-cyan-400/15 blur-2xl" />
                                <div className="relative z-10">
                                    <div className="flex items-center gap-2 mb-2.5 flex-wrap">
                                        <span className="px-2.5 py-0.5 rounded-lg text-xs font-bold bg-white/10 text-cyan-200 border border-white/15">
                                            {settings.currentSession} • {settings.currentTerm}
                                        </span>
                                        <span className={`px-2.5 py-0.5 rounded-lg text-xs font-bold border ${isPublishedLive ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' : 'bg-amber-500/20 text-amber-200 border-amber-400/30'}`}>
                                            {isPublishedLive ? `Timetable Published • Rev #${timetableMetadata.revisionId}` : hasDraft ? 'Draft Ready for Review' : 'Draft Mode'}
                                        </span>
                                    </div>
                                    <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-white tracking-tight">
                                        Admin Dashboard
                                    </h1>
                                    <p onClick={handleDevTap} className="text-blue-100/80 text-xs sm:text-sm mt-1 select-none w-fit">
                                        {settings.schoolName || currentSchool.name}
                                    </p>
                                </div>

                                <div className="relative z-10 flex items-center gap-2.5 sm:gap-3 shrink-0 flex-wrap">
                                    <button
                                        onClick={() => setActiveView('TIMETABLE')}
                                        className="px-4 sm:px-5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-cyan-500 to-blue-500 hover:from-cyan-400 hover:to-blue-400 text-white shadow-sm shadow-cyan-500/20 transition flex items-center gap-2 cursor-pointer"
                                    >
                                        <Calendar size={15} />
                                        View Master Timetable
                                    </button>
                                    <button
                                        onClick={() => setActiveView('TEACHERS')}
                                        className="px-4 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition flex items-center gap-2 cursor-pointer"
                                    >
                                        <Users size={15} />
                                        Faculty
                                    </button>
                                </div>
                            </div>

                            {/* Pending Teacher Anti-Imposter Verification Banner */}
                            {pendingTeachers.length > 0 && (
                                <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
                                    <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                                        <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0">
                                            <ShieldCheck size={22} />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <h3 className="font-black text-slate-900 dark:text-white text-sm md:text-base">
                                                    {pendingTeachers.length} Staff Verification {pendingTeachers.length === 1 ? 'Request' : 'Requests'} Waiting
                                                </h3>
                                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-blue-600 text-white">
                                                    Action Needed
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 break-words">
                                                {pendingTeachers.map(t => `${t.name} (@${t.username})`).slice(0, 3).join(', ')}{pendingTeachers.length > 3 ? ` +${pendingTeachers.length - 3} more` : ''} — Review and approve or deny imposter.
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => setActiveView('TEACHERS')}
                                        className="w-full md:w-auto px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-bold rounded-xl transition shadow-sm shrink-0 flex items-center justify-center gap-1.5 cursor-pointer"
                                    >
                                        <ShieldCheck size={15} />
                                        Review Faculty Requests
                                    </button>
                                </div>
                            )}

                            {/* 2. Four Core Metric Cards (Elevated with gradient icon wells) */}
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
                                <div 
                                    onClick={() => setActiveView('TEACHERS')}
                                    className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md hover:-translate-y-0.5 hover:border-blue-400 dark:hover:border-blue-600 transition-all cursor-pointer group min-w-0"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
                                        <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">Teachers</span>
                                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
                                            <Users size={15} />
                                        </div>
                                    </div>
                                    <div className="text-2xl sm:text-3xl font-black font-mono-num text-slate-900 dark:text-white">{teachers.length}</div>
                                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 truncate">
                                        <span className={`w-2 h-2 rounded-full shrink-0 ${onlineTeachers > 0 ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`} />
                                        <span className="font-mono-num truncate">{onlineTeachers} active now</span>
                                    </div>
                                </div>

                                <div 
                                    onClick={() => setActiveView('CLASSES')}
                                    className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md hover:-translate-y-0.5 hover:border-indigo-400 dark:hover:border-indigo-600 transition-all cursor-pointer group min-w-0"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
                                        <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">Classes</span>
                                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-xs shrink-0">
                                            <Grid size={15} />
                                        </div>
                                    </div>
                                    <div className="text-2xl sm:text-3xl font-black font-mono-num text-slate-900 dark:text-white">{classes.length}</div>
                                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">Junior & Senior cohorts</div>
                                </div>

                                <div 
                                    onClick={() => setActiveView('SUBJECTS')}
                                    className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md hover:-translate-y-0.5 hover:border-violet-400 dark:hover:border-violet-600 transition-all cursor-pointer group min-w-0"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
                                        <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">Subjects</span>
                                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-gradient-to-br from-violet-500 to-fuchsia-600 text-white flex items-center justify-center shadow-xs shrink-0">
                                            <BookOpen size={15} />
                                        </div>
                                    </div>
                                    <div className="text-2xl sm:text-3xl font-black font-mono-num text-slate-900 dark:text-white">{subjects.length}</div>
                                    <div className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">Curriculum courses</div>
                                </div>

                                <div 
                                    onClick={() => setActiveView('TIMETABLE')}
                                    className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md hover:-translate-y-0.5 hover:border-emerald-400 dark:hover:border-emerald-600 transition-all cursor-pointer group min-w-0"
                                >
                                    <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-3">
                                        <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">Lessons</span>
                                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-xs shrink-0">
                                            <CalendarClock size={15} />
                                        </div>
                                    </div>
                                    <div className="text-2xl sm:text-3xl font-black font-mono-num text-slate-900 dark:text-white">{totalSlotsScheduled}</div>
                                    <div className={`text-[11px] sm:text-xs font-semibold mt-1 flex items-center gap-1 truncate ${
                                        isPublishedLive
                                            ? completionPct === 100
                                                ? 'text-emerald-600 dark:text-emerald-400'
                                                : 'text-amber-600 dark:text-amber-400'
                                            : 'text-slate-400 dark:text-slate-500'
                                    }`}>
                                        <CheckCircle2 size={13} className="shrink-0" />
                                        <span className="truncate">{isPublishedLive ? `${completionPct}% Scheduled` : 'Not Published'}</span>
                                    </div>
                                </div>
                            </div>

                            {/* 3. Two Spacious Operational Cards */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                                
                                {/* Timetable Health & Allocation */}
                                <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
                                    <div className="flex items-center justify-between">
                                        <h2 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
                                            <Calendar size={18} className="text-blue-600 dark:text-blue-400" />
                                            Timetable Overview
                                        </h2>
                                        <span className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                                            !isPublishedLive
                                                ? 'text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                                                : liveClashCount === 0
                                                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-100 dark:border-emerald-800/70'
                                                    : 'text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800/70'
                                        }`}>
                                            {!isPublishedLive ? 'Draft #0' : `${liveClashCount} ${liveClashCount === 1 ? 'Clash' : 'Clashes'}`}
                                        </span>
                                    </div>

                                    <div className="space-y-2">
                                        <div className="flex justify-between text-xs font-semibold text-slate-600 dark:text-slate-300">
                                            <span>Instructional Slot Fill</span>
                                            <span>{completionPct}%</span>
                                        </div>
                                        <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                                            <div
                                                className={`h-full rounded-full transition-all duration-300 ${
                                                    liveClashCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'
                                                }`}
                                                style={{ width: `${completionPct}%` }}
                                            />
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-3 pt-2 text-xs text-slate-600 dark:text-slate-300">
                                        <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-800">
                                            <span className="text-slate-400 dark:text-slate-400 block text-[11px] mb-0.5">Distribution Brain</span>
                                            <strong className="text-slate-800 dark:text-slate-100">
                                                {distributionMode === 'EVEN_RANDOM' ? 'Even Random Spread' : 'Periods 1–4 Strict'}
                                            </strong>
                                        </div>
                                        <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-800">
                                            <span className="text-slate-400 dark:text-slate-400 block text-[11px] mb-0.5">Friday Worship</span>
                                            <strong className="text-slate-800 dark:text-slate-100">
                                                Periods {TIMETABLE_CONFIG.PERIODS_PER_DAY - 1} & {TIMETABLE_CONFIG.PERIODS_PER_DAY} Reserved
                                            </strong>
                                        </div>
                                    </div>

                                    <div className="pt-2 flex flex-col sm:flex-row gap-2">
                                        <button
                                            onClick={() => setActiveView('TIMETABLE')}
                                            className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                            <span>Open Master Timetable</span>
                                            <ArrowRight size={14} />
                                        </button>
                                        <button
                                            onClick={() => setActiveView('CONFLICT_ANALYTICS')}
                                            className="py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                                        >
                                            <BarChart3 size={14} />
                                            <span>Conflict Analytics</span>
                                        </button>
                                    </div>
                                </div>

                                {/* Recent Activity & Pending Actions */}
                                <div className="bg-white dark:bg-slate-900 rounded-2xl p-4 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
                                    <div className="flex items-center justify-between">
                                        <h2 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
                                            <ClipboardList size={18} className="text-indigo-600 dark:text-indigo-400" />
                                            Recent Activity
                                        </h2>
                                        {pendingRequests > 0 && (
                                            <span 
                                                onClick={() => setActiveView('REQUESTS')}
                                                className="text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-800/70 cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/60 transition"
                                            >
                                                {pendingRequests} Requests Pending
                                            </span>
                                        )}
                                    </div>

                                    <div className="space-y-2.5">
                                        {auditLogs && auditLogs.length > 0 ? (
                                            auditLogs.slice(0, 3).map((entry, idx) => (
                                                <div key={entry.id || idx} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                                                    <div className="flex items-center gap-2.5 truncate mr-2">
                                                        <FileText size={14} className="text-slate-400 shrink-0" />
                                                        <span className="font-medium text-slate-700 dark:text-slate-200 truncate">{entry.action}: {entry.details}</span>
                                                    </div>
                                                    <span className="text-[10px] text-slate-400 font-mono shrink-0">
                                                        {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </span>
                                                </div>
                                            ))
                                        ) : (
                                            <p className="text-xs text-slate-400 py-3 text-center">No recent activity logs.</p>
                                        )}
                                    </div>

                                    <div className="pt-2">
                                        <button
                                            onClick={() => setActiveView('AUDIT')}
                                            className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold text-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                                        >
                                            <span>View Audit Trail</span>
                                            <ArrowRight size={14} />
                                        </button>
                                    </div>
                                </div>

                            </div>

                        </div>
                    );
                })()}

                {/* --- MANUAL VIEW --- */}
                {activeView === 'MANUAL' && (
                    <UserGuide role="ADMIN" />
                )}

                {/* --- SETTINGS VIEW --- */}
                {activeView === 'SETTINGS' && (
                    <div className="max-w-5xl mx-auto pb-20 animate-in fade-in duration-500">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
                            <div>
                                <h1 className="text-3xl font-black text-slate-900 dark:text-white">Configuration</h1>
                                <p className="text-slate-500 dark:text-slate-400">Configure institution identity, live bell schedule timings, and solver rules.</p>
                            </div>
                            {unsavedSettings && (
                                <button onClick={handleSaveSettings} className="px-6 py-3 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 shadow-sm flex items-center justify-center gap-2 w-full md:w-auto">
                                    <Save size={18}/> Save Changes
                                </button>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-8">
                            {/* School Identity */}
                            <section className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-8 shadow-sm border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center gap-3 mb-6">
                                    <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0"><School size={20}/></div>
                                    <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">School Identity</h2>
                                </div>
                                <div className="space-y-5">
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Institution Name</label>
                                        <input type="text" value={settings.schoolName} onChange={(e) => handleSettingChange('schoolName', e.target.value)} className="w-full p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"/>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Academic Session</label>
                                            <input type="text" value={settings.currentSession} onChange={(e) => handleSettingChange('currentSession', e.target.value)} className="w-full p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"/>
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Current Term</label>
                                            <select value={settings.currentTerm} onChange={(e) => handleSettingChange('currentTerm', e.target.value)} className="w-full p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition">
                                                <option value="1st Term">1st Term</option>
                                                <option value="2nd Term">2nd Term</option>
                                                <option value="3rd Term">3rd Term</option>
                                            </select>
                                        </div>
                                    </div>
                                </div>
                            </section>

                            {/* Real Bell Schedule Configurator */}
                            <section className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-8 shadow-sm border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center gap-3 mb-6">
                                    <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0"><CalendarClock size={20}/></div>
                                    <div>
                                        <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">Bell Schedule</h2>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">Applies live to grids, PDFs, Excel exports & teacher calendars</p>
                                    </div>
                                </div>
                                <div className="space-y-4">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">First Bell Start Time</label>
                                            <input
                                                type="time"
                                                value={settings.schoolStartTime || '08:05'}
                                                onChange={(e) => handleSettingChange('schoolStartTime', e.target.value || '08:05')}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Period Duration (Mins)</label>
                                            <input
                                                type="number"
                                                min="20"
                                                max="90"
                                                value={settings.periodDuration || 40}
                                                onChange={(e) => handleSettingChange('periodDuration', Math.max(20, Math.min(90, parseInt(e.target.value, 10) || 40)))}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Short Break (After P4)</label>
                                            <input
                                                type="number"
                                                min="0"
                                                max="60"
                                                value={settings.breakDurationShort ?? 15}
                                                onChange={(e) => handleSettingChange('breakDurationShort', Math.max(0, Math.min(60, parseInt(e.target.value, 10) || 0)))}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Long Break (After P7)</label>
                                            <input
                                                type="number"
                                                min="0"
                                                max="90"
                                                value={settings.breakDurationLong ?? 30}
                                                onChange={(e) => handleSettingChange('breakDurationLong', Math.max(0, Math.min(90, parseInt(e.target.value, 10) || 0)))}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            />
                                        </div>
                                    </div>
                                    <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-800">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">Live Daily Bell Preview (Mon–Fri • {TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS} Instructional Slots)</div>
                                        <div className="flex flex-wrap gap-1.5">
                                            {bellSchedule.columns.map((col, idx) => (
                                                <span
                                                    key={idx}
                                                    className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold ${
                                                        col.type === 'BREAK'
                                                            ? 'bg-amber-100/80 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60'
                                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
                                                    }`}
                                                >
                                                    {col.label}: {col.time}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </section>

                            {/* Real Solver & Faculty Defaults */}
                            <section className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-8 shadow-sm border border-slate-200 dark:border-slate-800">
                                <div className="flex items-center gap-3 mb-6">
                                    <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0"><Sliders size={20}/></div>
                                    <div>
                                        <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">Solver & Faculty Constraints</h2>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">Enforced during automated timetable generation & fatigue checks</p>
                                    </div>
                                </div>
                                <div className="space-y-5">
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Max Consecutive Teacher Periods (Before Fatigue Alert)</label>
                                        <div className="flex items-center gap-4">
                                            <input
                                                type="range"
                                                min="2"
                                                max="6"
                                                value={settings.maxConsecutiveTeacherPeriods || 4}
                                                onChange={(e) => handleSettingChange('maxConsecutiveTeacherPeriods', parseInt(e.target.value, 10))}
                                                className="flex-1 accent-blue-600 h-2 bg-slate-100 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer"
                                            />
                                            <span className="w-12 h-12 flex items-center justify-center bg-slate-100 dark:bg-slate-800 rounded-xl font-bold text-slate-700 dark:text-slate-100">{settings.maxConsecutiveTeacherPeriods || 4}</span>
                                        </div>
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">School Default Weekly Period Cap / Teacher</label>
                                        <div className="flex items-center gap-4">
                                            <input
                                                type="range"
                                                min="10"
                                                max="38"
                                                value={settings.maxWeeklyPeriodsPerTeacher || 30}
                                                onChange={(e) => handleSettingChange('maxWeeklyPeriodsPerTeacher', parseInt(e.target.value, 10))}
                                                className="flex-1 accent-blue-600 h-2 bg-slate-100 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer"
                                            />
                                            <span className="w-12 h-12 flex items-center justify-center bg-slate-100 dark:bg-slate-800 rounded-xl font-bold text-slate-700 dark:text-slate-100">{settings.maxWeeklyPeriodsPerTeacher || 30}</span>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Default Brain Mode</label>
                                            <select
                                                value={settings.defaultDistributionMode || 'CORE_MORNING'}
                                                onChange={(e) => handleSettingChange('defaultDistributionMode', e.target.value as DistributionMode)}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-sm text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            >
                                                <option value="CORE_MORNING">Core Morning Strict</option>
                                                <option value="EVEN_RANDOM">Even Random Mix</option>
                                            </select>
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 uppercase ml-1 mb-1.5 block">Default Optimization</label>
                                            <select
                                                value={settings.defaultOptimizationGoal || 'BALANCED'}
                                                onChange={(e) => handleSettingChange('defaultOptimizationGoal', e.target.value as OptimizationGoal)}
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-sm text-slate-700 dark:text-slate-100 outline-none focus:border-blue-500 transition"
                                            >
                                                <option value="BALANCED">Balanced</option>
                                                <option value="TEACHER_FRIENDLY">Teacher-Friendly</option>
                                                <option value="STUDENT_FRIENDLY">Student-Friendly</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                                        <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
                                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Respect Teacher Availability</span>
                                            <input
                                                type="checkbox"
                                                checked={settings.respectTeacherPreferences !== false}
                                                onChange={(e) => handleSettingChange('respectTeacherPreferences', e.target.checked)}
                                                className="w-4 h-4 accent-blue-600"
                                            />
                                        </label>
                                        <label className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
                                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200">Friday Afternoon Relaxation</span>
                                            <input
                                                type="checkbox"
                                                checked={Boolean(settings.fridayRelaxation)}
                                                onChange={(e) => handleSettingChange('fridayRelaxation', e.target.checked)}
                                                className="w-4 h-4 accent-blue-600"
                                            />
                                        </label>
                                    </div>
                                </div>
                            </section>

                            {/* Read-only System Health & Permanent Data Protection Summary */}
                            <SystemHealthPanel
                                onOpenVersionHistory={() => setShowVersionHistoryModal(true)}
                                onOpenWhatsNew={async () => {
                                    try {
                                        const res = await storage.fetchWhatsNew();
                                        setWhatsNewPreviewRelease(res?.latestRelease || res?.latestPendingRelease || LATEST_RELEASE);
                                    } catch {
                                        setWhatsNewPreviewRelease(LATEST_RELEASE);
                                    }
                                }}
                            />

                            {/* Danger Zone */}
                            <section className="bg-red-50/50 dark:bg-red-950/25 rounded-2xl p-5 sm:p-8 shadow-sm border border-red-100 dark:border-red-900/50">
                                <div className="flex items-center gap-3 mb-6">
                                    <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-900/50 text-red-600 dark:text-red-400 flex items-center justify-center"><AlertOctagon size={20}/></div>
                                    <h2 className="text-xl font-bold text-red-900 dark:text-red-200">Danger Zone</h2>
                                </div>
                                <div className="space-y-4">
                                    <p className="text-sm text-red-700/80 dark:text-red-300/80 leading-relaxed">
                                        Resetting the system will permanently delete all teachers, classes, subjects, and generated timetables. This action cannot be undone.
                                    </p>
                                    {confirmSystemReset ? (
                                        <div className="p-4 rounded-xl bg-red-100/80 dark:bg-red-950/70 border border-red-300 dark:border-red-800 space-y-3">
                                            <p className="text-xs font-bold text-red-800 dark:text-red-200">
                                                Confirm permanent factory reset? All school rosters and schedules will be wiped.
                                            </p>
                                            <div className="flex gap-2">
                                                <button
                                                    type="button"
                                                    onClick={handleSystemReset}
                                                    className="flex-1 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-xs transition flex items-center justify-center gap-1.5"
                                                >
                                                    <Trash2 size={16}/> Confirm Permanent Reset
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmSystemReset(false)}
                                                    className="px-4 py-3 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-xs border border-slate-200 dark:border-slate-700"
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <button type="button" onClick={() => setConfirmSystemReset(true)} className="w-full py-4 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 rounded-xl font-bold hover:bg-red-600 dark:hover:bg-red-600 hover:text-white dark:hover:text-white transition-all shadow-sm flex items-center justify-center gap-2">
                                            <Trash2 size={18}/> Factory Reset System
                                        </button>
                                    )}
                                </div>
                            </section>
                        </div>
                    </div>
                )}
                
                {/* --- INBOX VIEW --- */}
                {activeView === 'INBOX' && (
                    <div className="min-h-[460px] md:h-[calc(100vh-140px)] flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden animate-in fade-in">
                        <div className="p-4 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 bg-slate-50/50 dark:bg-slate-900/80">
                            <div>
                                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">Inbox</h2>
                                <p className="text-sm text-slate-500 dark:text-slate-400">Notifications & System Alerts</p>
                            </div>
                            <div className="flex gap-2 items-center flex-wrap">
                                {notifications.some(n => !n.isRead) && (
                                    <button onClick={handleMarkAllRead} className="mr-1 px-3 py-2 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 rounded-xl text-xs font-bold hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors flex items-center gap-2">
                                        <CheckCheck size={14}/> Mark All Read
                                    </button>
                                )}
                                {['ALL', 'UNREAD', 'ALERTS'].map((f) => (
                                    <button 
                                        key={f}
                                        onClick={() => setInboxFilter(f as any)}
                                        className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all ${inboxFilter === f ? 'bg-slate-900 dark:bg-blue-600 text-white shadow-sm' : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'}`}
                                    >
                                        {f}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/30 dark:bg-slate-950/40 custom-scrollbar">
                            {filteredNotifications.length === 0 && (
                                <div className="flex flex-col items-center justify-center h-full text-slate-400 opacity-60">
                                    <Inbox size={48} className="mb-4"/>
                                    <p>No messages found</p>
                                </div>
                            )}
                            {filteredNotifications.map(n => {
                                const isExpanded = expandedNotif === n.id;
                                return (
                                    <div 
                                        key={n.id} 
                                        onClick={() => { if(!n.isRead) handleMarkRead(n.id); setExpandedNotif(isExpanded ? null : n.id); }}
                                        className={`bg-white dark:bg-slate-900 border rounded-2xl p-5 cursor-pointer transition-all duration-300 hover:shadow-md ${n.isRead ? 'border-slate-100 dark:border-slate-800 opacity-90' : 'border-blue-200 dark:border-blue-700 shadow-sm ring-1 ring-blue-50 dark:ring-blue-900/50'}`}
                                    >
                                        <div className="flex items-start gap-4">
                                            <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${n.type === 'ALERT' ? 'bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400' : n.type === 'SUCCESS' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400' : 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'}`}>
                                                {n.type === 'ALERT' ? <AlertTriangle size={20}/> : n.type === 'SUCCESS' ? <CheckCircle size={20}/> : <Info size={20}/>}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="flex justify-between items-start mb-1">
                                                    <h4 className={`text-sm ${n.isRead ? 'font-semibold text-slate-700 dark:text-slate-300' : 'font-bold text-slate-900 dark:text-white'}`}>{n.title || 'Notification'}</h4>
                                                    <span className="text-[10px] font-bold text-slate-400 whitespace-nowrap ml-2">{new Date(n.timestamp).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>
                                                </div>
                                                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed truncate">{n.message}</p>
                                                
                                                <div className={`grid transition-all duration-300 ease-in-out ${isExpanded ? 'grid-rows-[1fr] opacity-100 mt-4 pt-4 border-t border-slate-50 dark:border-slate-800' : 'grid-rows-[0fr] opacity-0 h-0 overflow-hidden'}`}>
                                                    <div className="overflow-hidden">
                                                        <div className="text-sm text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 p-4 rounded-xl leading-relaxed whitespace-pre-wrap">
                                                            {n.details || n.message}
                                                        </div>
                                                        <div className="flex justify-end mt-4">
                                                            <button 
                                                                onClick={(e) => { e.stopPropagation(); storage.deleteNotification(n.id); loadData(); }}
                                                                className="text-xs font-bold text-red-400 hover:text-red-600 flex items-center gap-1"
                                                            >
                                                                <Trash size={14}/> Delete
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            {!n.isRead && !isExpanded && <div className="w-2 h-2 rounded-full bg-blue-500 mt-2"></div>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* --- REPORTS VIEW (UPDATED) --- */}
                {activeView === 'REPORTS' && (
                    <div className="space-y-6 animate-in fade-in duration-500">
                        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                            <div>
                                <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">System Reports</h2>
                                <p className="text-slate-400 text-sm">Conflict analysis and generation logs.</p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setActiveView('CONFLICT_ANALYTICS')}
                                    className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                                >
                                    <BarChart3 size={14} />
                                    <span>D3 Conflict Heatmap</span>
                                </button>
                                {/* TAB SWITCHER */}
                                <div className="flex flex-wrap bg-white dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm">
                                    <button 
                                        onClick={() => setReportTab('INTER')} 
                                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${reportTab==='INTER' ? 'bg-slate-900 dark:bg-blue-600 text-white shadow' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                                    >
                                        Interclashes
                                    </button>
                                    <button 
                                        onClick={() => setReportTab('EXTRA')} 
                                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${reportTab==='EXTRA' ? 'bg-slate-900 dark:bg-blue-600 text-white shadow' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                                    >
                                        Extraclashes
                                    </button>
                                    <button 
                                        onClick={() => setReportTab('ROOM')} 
                                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${reportTab==='ROOM' ? 'bg-slate-900 dark:bg-blue-600 text-white shadow' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                                    >
                                        Venue Clashes
                                    </button>
                                    <button 
                                        onClick={() => setReportTab('ALL')} 
                                        className={`px-4 py-2 rounded-lg text-sm font-bold transition-all ${reportTab==='ALL' ? 'bg-slate-900 dark:bg-blue-600 text-white shadow' : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'}`}
                                    >
                                        Generation Logs
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* CONTENT AREA */}
                        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm min-h-[420px] p-4 sm:p-8">
                            {reportTab === 'ALL' ? (
                                <LogViewer logs={generationLogs} />
                            ) : (
                                /* Filter Conflicts based on Tab */
                                (() => {
                                    const filteredConflicts = conflicts.filter(c => {
                                        if (reportTab === 'INTER') return c.category === 'INTER_CLASH';
                                        if (reportTab === 'EXTRA') return c.category === 'EXTRA_CLASH';
                                        if (reportTab === 'ROOM') return c.category === 'ROOM_CLASH';
                                        return true;
                                    });

                                    if (filteredConflicts.length === 0) {
                                        return (
                                            <div className="flex flex-col items-center justify-center h-full py-20 opacity-60">
                                                <CheckCircle size={64} className="text-emerald-500 mb-4"/>
                                                <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100">
                                                    No {reportTab === 'INTER' ? 'Interclashes' : reportTab === 'EXTRA' ? 'Extraclashes' : reportTab === 'ROOM' ? 'Venue Clashes' : 'Conflicts'} Detected
                                                </h3>
                                                <p className="text-sm text-slate-500 dark:text-slate-400">The schedule is clean in this category.</p>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div className="space-y-4">
                                            {filteredConflicts.map((conflict) => (
                                                <div key={conflict.id} className={`p-4 sm:p-6 rounded-2xl border flex flex-col gap-4 ${
                                                    conflict.category === 'INTER_CLASH' ? 'bg-red-50/60 dark:bg-red-950/30 border-red-100 dark:border-red-900/60' :
                                                    conflict.category === 'EXTRA_CLASH' ? 'bg-orange-50/60 dark:bg-orange-950/30 border-orange-100 dark:border-orange-900/60' :
                                                    conflict.category === 'ROOM_CLASH' ? 'bg-purple-50/60 dark:bg-purple-950/30 border-purple-100 dark:border-purple-900/60' :
                                                    'bg-slate-50 dark:bg-slate-800/70 border-slate-100 dark:border-slate-700'
                                                }`}>
                                                    <div className="flex items-start gap-3 sm:gap-4">
                                                        <div className={`p-2.5 sm:p-3 rounded-xl shrink-0 ${
                                                            conflict.category === 'INTER_CLASH' ? 'bg-red-100 dark:bg-red-900/50 text-red-600 dark:text-red-300' :
                                                            conflict.category === 'EXTRA_CLASH' ? 'bg-orange-100 dark:bg-orange-900/50 text-orange-600 dark:text-orange-300' :
                                                            conflict.category === 'ROOM_CLASH' ? 'bg-purple-100 dark:bg-purple-900/50 text-purple-600 dark:text-purple-300' :
                                                            'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                                        }`}>
                                                            <AlertTriangle size={22}/>
                                                        </div>
                                                        <div className="flex-1 min-w-0">
                                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 mb-1.5">
                                                                <div className="flex items-center gap-2 flex-wrap">
                                                                    <h4 className={`font-bold text-base ${
                                                                        conflict.category === 'INTER_CLASH' ? 'text-red-900 dark:text-red-200' :
                                                                        conflict.category === 'EXTRA_CLASH' ? 'text-orange-900 dark:text-orange-200' :
                                                                        conflict.category === 'ROOM_CLASH' ? 'text-purple-900 dark:text-purple-200' :
                                                                        'text-slate-800 dark:text-slate-100'
                                                                    }`}>
                                                                        {conflict.category === 'INTER_CLASH' ? 'Interclash Detected' : 
                                                                         conflict.category === 'EXTRA_CLASH' ? 'Extraclash Detected' : 
                                                                         conflict.category === 'ROOM_CLASH' ? 'Venue Clash Detected' : 'System Warning'}
                                                                    </h4>
                                                                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/60 dark:bg-slate-800/80 border border-black/5 dark:border-slate-700 opacity-80">
                                                                        {conflict.type}
                                                                    </span>
                                                                </div>
                                                                <button
                                                                    onClick={() => handleGetConflictFix(conflict)}
                                                                    disabled={loadingFixId === conflict.id}
                                                                    className="self-start sm:self-auto flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-700 transition-all shadow-2xs shrink-0"
                                                                >
                                                                    {loadingFixId === conflict.id ? (
                                                                        <Loader2 size={14} className="animate-spin text-indigo-600 dark:text-indigo-400" />
                                                                    ) : (
                                                                        <Sparkles size={14} className="text-indigo-600 dark:text-indigo-400" />
                                                                    )}
                                                                    <span>Suggest Fix</span>
                                                                </button>
                                                            </div>
                                                            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-2">{conflict.message}</p>
                                                            <div className="flex gap-4 text-xs font-mono opacity-60">
                                                                {conflict.day !== undefined && <span>Day: {DAYS[conflict.day]}</span>}
                                                                {conflict.period !== undefined && <span>Period: {bellSchedule.periods[conflict.period]?.label || `P${conflict.period + 1}`}</span>}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    {conflictFixes[conflict.id] && (
                                                        <div className="p-4 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-800/70 text-indigo-900 dark:text-indigo-200 text-xs font-medium flex items-start gap-3 animate-in fade-in">
                                                            <Sparkles size={16} className="text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                                                            <div>
                                                                <span className="font-bold text-indigo-950 dark:text-indigo-100 block mb-0.5">AI Recommended Resolution:</span>
                                                                {conflictFixes[conflict.id]}
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    );
                                })()
                            )}
                        </div>
                    </div>
                )}
                
                {/* --- CONFLICT ANALYTICS VIEW (D3) --- */}
                {activeView === 'CONFLICT_ANALYTICS' && (
                    <ConflictAnalyticsView
                        grid={grid}
                        draftGrid={draftGrid}
                        hasDraft={hasDraft}
                        classes={classes}
                        teachers={teachers}
                        subjects={subjects}
                        rooms={rooms}
                        settings={settings}
                        onJumpToClassInSchedule={(classId, useDraft) => {
                            setSelectedClassId(classId);
                            if (useDraft && hasDraft && draftGrid) {
                                setActiveScheduleTab('DRAFT');
                            } else {
                                setActiveScheduleTab('PUBLISHED');
                            }
                            setActiveView('TIMETABLE');
                        }}
                        onRequestConflictFix={handleGetConflictFix}
                        conflictFixes={conflictFixes}
                        loadingFixId={loadingFixId}
                    />
                )}

                {/* --- JAMB LESSONS MANAGEMENT VIEW --- */}
                {activeView === 'JAMB' && (
                    <JambManagementView
                        config={jambConfig || DEFAULT_JAMB_CONFIG}
                        jambSubjects={jambSubjects}
                        assignments={jambAssignments}
                        classes={classes}
                        teachers={teachers}
                        rooms={rooms}
                        settings={settings}
                        regularGrid={grid}
                        draftGrid={draftGrid}
                        canEdit={currentUser?.tier !== 'SUPPORT_ADMIN'}
                        onSaveConfig={async (nextCfg) => {
                            await storage.saveJambConfig(nextCfg);
                            setJambConfig(storage.getJambConfig());
                        }}
                        onSaveSubject={async (sub) => {
                            await storage.saveJambSubject(sub);
                            setJambSubjects(storage.getJambSubjects());
                        }}
                        onDeleteSubject={async (id, cascade) => {
                            await storage.deleteJambSubject(id, cascade);
                            setJambSubjects(storage.getJambSubjects());
                            setJambAssignments(storage.getJambAssignments());
                        }}
                        onSaveAssignment={async (asg) => {
                            await storage.saveJambAssignment(asg);
                            setJambAssignments(storage.getJambAssignments());
                        }}
                        onDeleteAssignment={async (id) => {
                            await storage.deleteJambAssignment(id);
                            setJambAssignments(storage.getJambAssignments());
                        }}
                        onCleanupOrphanedTeachers={async () => {
                            const result = await storage.cleanupOrphanedTeachers();
                            setJambSubjects(storage.getJambSubjects());
                            setJambAssignments(storage.getJambAssignments());
                            setGrid(storage.getTimetable());
                            setDraftGrid(storage.getDraftTimetable());
                            return { removedCount: result.removedCount };
                        }}
                        onOpenMasterSchedule={(classId) => {
                            if (classId) {
                                setSelectedClassId(classId);
                            }
                            setActiveView('TIMETABLE');
                        }}
                        showToast={showToast}
                    />
                )}

                {/* --- TIMETABLE VIEW --- */}
                {activeView === 'TIMETABLE' && (() => {
                    const baseDisplayGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : grid;
                    const currentDisplayGrid = (showJambOverlay && jambConfig.enabled && jambAssignments.length > 0)
                        ? projectJambOntoClassGrid({
                              baseGrid: baseDisplayGrid,
                              config: jambConfig,
                              jambSubjects,
                              assignments: jambAssignments,
                              classes,
                              settings,
                          })
                        : baseDisplayGrid;
                    return (
                    <div className="space-y-6 animate-in fade-in duration-500">
                        {/* AUTHORITATIVE REVISION & DRAFT STATUS BANNER */}
                        {(() => {
                            const hasPublishedGrid = !!(grid && Object.keys(grid).some(k => k !== '_revisionId' && (classes.length === 0 || classes.some(c => c.id === k))));
                            const isUnpublishedBaseline = !hasPublishedGrid || timetableMetadata.revisionId === 0 || timetableMetadata.status === 'DRAFT';
                            return (
                        <div className={`p-5 rounded-2xl border shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4 transition-all ${
                            hasDraft 
                                ? 'bg-amber-50/90 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100' 
                                : isUnpublishedBaseline
                                    ? 'bg-slate-800 dark:bg-slate-900 border-slate-700 dark:border-slate-800 text-white'
                                    : 'bg-slate-900 dark:bg-slate-900 border-slate-800 text-white'
                        }`}>
                            <div className="flex items-center gap-3.5">
                                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                                    hasDraft ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300' : isUnpublishedBaseline ? 'bg-slate-700 text-amber-300 border border-slate-600' : 'bg-blue-600/30 text-blue-400 border border-blue-500/30'
                                }`}>
                                    {hasDraft ? <AlertTriangle size={20} /> : <ShieldCheck size={20} />}
                                </div>
                                <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h4 className="font-extrabold text-sm md:text-base">
                                            {hasDraft
                                                ? 'Unpublished Schedule Draft Active'
                                                : isUnpublishedBaseline
                                                    ? 'Draft 0 — No Published Timetable Yet'
                                                    : 'Authoritative Master Schedule Active'}
                                        </h4>
                                        <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                                            hasDraft
                                                ? 'bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200'
                                                : isUnpublishedBaseline
                                                    ? 'bg-amber-500/20 text-amber-200 border border-amber-400/30'
                                                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                        }`}>
                                            {isUnpublishedBaseline ? 'Draft #0 • Not Published' : `Published Revision #${timetableMetadata.revisionId}`}
                                        </span>
                                    </div>
                                    <p className={`text-xs mt-0.5 ${hasDraft ? 'text-amber-800 dark:text-amber-200/90' : 'text-slate-400'}`}>
                                        {hasDraft 
                                            ? (isUnpublishedBaseline
                                                ? 'A generated schedule draft is ready for review. No timetable has been published to faculty or students yet.'
                                                : `A newly generated schedule draft is awaiting approval. Faculty and public portals will continue displaying Revision #${timetableMetadata.revisionId} until you publish.`)
                                            : isUnpublishedBaseline
                                                ? 'System is at Draft #0. Generate and publish a master timetable when ready.'
                                                : `Officially released by ${timetableMetadata.publishedBy} • Synced monotonically across all devices.`}
                                    </p>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 w-full md:w-auto flex-wrap">
                                {hasDraft && (
                                    <>
                                        <div className="bg-amber-100/80 dark:bg-slate-900/70 p-1 rounded-xl flex flex-wrap items-center border border-amber-200 dark:border-amber-800/60">
                                            <button
                                                onClick={() => setActiveScheduleTab('PUBLISHED')}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                                    activeScheduleTab === 'PUBLISHED'
                                                        ? 'bg-white dark:bg-slate-800 text-slate-800 dark:text-white shadow-sm'
                                                        : 'text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100'
                                                }`}
                                            >
                                                {isUnpublishedBaseline ? 'Live (None yet)' : `Live (Rev #${timetableMetadata.revisionId})`}
                                            </button>
                                            <button
                                                onClick={() => setActiveScheduleTab('DRAFT')}
                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                                    activeScheduleTab === 'DRAFT'
                                                        ? 'bg-amber-600 text-white shadow-sm'
                                                        : 'text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100'
                                                }`}
                                            >
                                                Draft Preview
                                            </button>
                                        </div>

                                        <button
                                            onClick={() => handlePublishDraft(false)}
                                            disabled={isPublishing}
                                            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-all shadow-md flex items-center gap-1.5 shrink-0"
                                            title="Publish Draft as authoritative schedule"
                                        >
                                            {isPublishing ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                                            <span>Publish Timetable</span>
                                        </button>

                                        <button
                                            onClick={handleDiscardDraft}
                                            className="px-3 py-2.5 bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 hover:bg-amber-100/50 dark:hover:bg-slate-700 text-amber-900 dark:text-amber-200 font-bold text-xs rounded-xl transition-all shrink-0"
                                            title="Discard this draft"
                                        >
                                            Discard
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                            );
                        })()}

                        {/* CREATION MODE SWITCHER: AUTO GENERATOR VS MANUAL BUILDER */}
                        {currentUser.tier !== 'SUPPORT_ADMIN' && (
                            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                                        {timetableCreationMode === 'MANUAL' ? <Pencil size={18} /> : <Cpu size={18} />}
                                    </div>
                                    <div>
                                        <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                                            {timetableCreationMode === 'MANUAL' ? 'Manual Timetable Studio' : 'Automated Timetable Generator'}
                                        </h4>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                            {timetableCreationMode === 'MANUAL'
                                                ? 'Pick a subject on the left and click any slot on the grid to place with live clash checking.'
                                                : 'Use the solver engine to generate schedules automatically, or switch to Manual Builder.'}
                                        </p>
                                    </div>
                                </div>
                                <div className="inline-flex p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0 self-start sm:self-auto">
                                    <button
                                        type="button"
                                        onClick={() => setTimetableCreationMode('AUTO')}
                                        className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                                            timetableCreationMode === 'AUTO'
                                                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        <Cpu size={14} />
                                        <span>Auto Generator</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setTimetableCreationMode('MANUAL')}
                                        className={`px-3.5 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                                            timetableCreationMode === 'MANUAL'
                                                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        <Pencil size={14} />
                                        <span>Manual Builder</span>
                                    </button>
                                </div>
                            </div>
                        )}

                        {timetableCreationMode === 'MANUAL' && currentUser.tier !== 'SUPPORT_ADMIN' ? (
                            <ManualTimetableBuilder
                                initialGrid={currentDisplayGrid}
                                classes={classes}
                                subjects={subjects}
                                teachers={teachers}
                                rooms={rooms}
                                settings={settings}
                                selectedClassId={selectedClassId}
                                onSelectClassId={setSelectedClassId}
                                onSaveDraft={handleSaveManualDraft}
                                onPublish={handlePublishManualGrid}
                                isPublishing={isPublishing}
                                onNotify={showToast}
                                periodsPerDay={TIMETABLE_CONFIG.PERIODS_PER_DAY}
                            />
                        ) : (
                            <>
                        {/* OPTIMIZATION STRATEGY & DISTRIBUTION BRAIN SELECTOR BAR */}
                        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                            <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                                <div className="flex items-center gap-2">
                                    <Cpu className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
                                    <div>
                                        <h4 className="text-sm font-black text-slate-800 dark:text-slate-100">Timetable Solver Brain</h4>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">
                                            {distributionMode === 'EVEN_RANDOM'
                                                ? 'Brain 2 active: Evenly & randomly spreads ALL subjects (including cores) across morning, midday & afternoon.'
                                                : 'Brain 1 active: Standard engine prioritizing core subjects (Math, English & Cores) in prime morning periods.'}
                                        </p>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full md:w-auto shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setDistributionMode('CORE_MORNING')}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap border ${
                                            distributionMode === 'CORE_MORNING'
                                                ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-600/20'
                                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                        }`}
                                    >
                                        <Sunrise size={15} />
                                        <span>Core Morning Brain</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setDistributionMode('EVEN_RANDOM')}
                                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 whitespace-nowrap border ${
                                            distributionMode === 'EVEN_RANDOM'
                                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/20'
                                                : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                        }`}
                                    >
                                        <Shuffle size={15} />
                                        <span>Even Random Mix Brain</span>
                                    </button>
                                </div>
                            </div>

                            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                                <div className="flex items-center gap-2">
                                    <Sparkles className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                    <div>
                                        <h4 className="text-sm font-black text-slate-800 dark:text-slate-100">Generation Heuristics & Strategy</h4>
                                        <p className="text-xs text-slate-500 dark:text-slate-400">Choose the algorithmic goal for the active solver brain</p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2 w-full md:w-auto">
                                    {[
                                        { id: 'BALANCED', label: 'Balanced Default' },
                                        { id: 'TEACHER_FRIENDLY', label: 'Teacher Friendly' },
                                        { id: 'STUDENT_FRIENDLY', label: 'Student Friendly' }
                                    ].map(g => (
                                        <button
                                            key={g.id}
                                            onClick={() => setOptimizationGoal(g.id as OptimizationGoal)}
                                            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                                                optimizationGoal === g.id 
                                                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20' 
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                            }`}
                                        >
                                            {g.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-col md:flex-row md:justify-between md:items-center bg-white dark:bg-slate-900 p-4 md:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 gap-4 shadow-sm">
                             <div className="flex items-center gap-3 w-full md:w-auto">
                                <div className="bg-slate-100 dark:bg-slate-800 p-2 rounded-xl text-slate-500 dark:text-slate-400 shrink-0"><Filter size={18}/></div>
                                <ClassSelectMenu
                                    classes={classes}
                                    selectedClassId={selectedClassId}
                                    onSelect={setSelectedClassId}
                                />
                             </div>
                             
                             <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto items-center">
                                <label className="flex items-center gap-2 cursor-pointer group">
                                    <div className="relative">
                                        <input 
                                            type="checkbox" 
                                            checked={preserveManualEdits} 
                                            onChange={e => setPreserveManualEdits(e.target.checked)} 
                                            className="sr-only peer"
                                        />
                                        <div className="w-10 h-5 bg-slate-200 dark:bg-slate-700 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                                    </div>
                                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-200 transition-colors">Preserve Locks</span>
                                </label>
                                
                                {currentUser.tier !== 'SUPPORT_ADMIN' && (
                                    <button 
                                        onClick={handleGenerate} 
                                        disabled={isGenerating} 
                                        className="w-full sm:w-auto px-5 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-sm font-bold rounded-xl disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 cursor-pointer"
                                    >
                                        {isGenerating ? <Loader2 size={18} className="animate-spin"/> : <Zap size={18}/>} 
                                        <span>{isGenerating ? 'Generating...' : 'Generate'}</span>
                                    </button>
                                )}

                                {hasDraft && (
                                    <button
                                        onClick={() => handlePublishDraft(false)}
                                        disabled={isPublishing}
                                        className="w-full sm:w-auto px-5 py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2"
                                        title="Publish Draft to All Faculty & Viewers"
                                    >
                                        {isPublishing ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
                                        <span>Publish Draft</span>
                                    </button>
                                )}

                                <button
                                    onClick={runAIAudit}
                                    disabled={isAuditingWithAI}
                                    className="w-full sm:w-auto px-4 py-3 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 font-bold text-sm rounded-xl transition border border-indigo-200/80 dark:border-indigo-800/70 flex items-center justify-center gap-2"
                                    title="Audit timetable quality with Gemini"
                                >
                                    {isAuditingWithAI ? <Loader2 size={18} className="animate-spin text-indigo-600 dark:text-indigo-400"/> : <Sparkles size={18} className="text-indigo-600 dark:text-indigo-400"/>}
                                    <span>AI Audit</span>
                                </button>

                                {/* TIMETABLE EXPORT DROPDOWN (ALL CLASSES) */}
                                <div className="relative w-full sm:w-auto" ref={exportMenuRef}>
                                    <button
                                        onClick={() => setShowExportMenu(!showExportMenu)}
                                        className="w-full sm:w-auto px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl transition-all shadow-sm flex items-center justify-center gap-2"
                                        title="Export Timetables (All Classes)"
                                    >
                                        <Download size={18} />
                                        <span>Export Timetables</span>
                                        <ChevronDown size={16} className={showExportMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
                                    </button>

                                    {showExportMenu && (() => {
                                        const exportGrid = currentDisplayGrid || {};
                                        const activeSourceLabel = activeScheduleTab === 'DRAFT' ? 'Draft Preview' : 'Published';
                                        return (
                                        <div className="absolute left-0 sm:left-auto right-0 mt-2 w-full sm:w-80 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 py-3 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                                            <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                                                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">Complete School Export</div>
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${activeScheduleTab === 'DRAFT' ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'}`}>
                                                    {activeSourceLabel}
                                                </span>
                                            </div>
                                            
                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateMasterPDFBooklet(exportGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-indigo-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 group-hover:bg-rose-100 dark:group-hover:bg-rose-900/60 transition-colors mt-0.5">
                                                    <FileText size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Master PDF Booklet</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 font-bold">All Classes</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Every class timetable in a single paginated booklet</p>
                                                </div>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateExcelWorkbook(exportGrid, 'CLASSES', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-emerald-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 group-hover:bg-emerald-100 dark:group-hover:bg-emerald-900/60 transition-colors mt-0.5">
                                                    <Download size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Excel Workbook (.xlsx)</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 font-bold">All Classes</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Full multi-sheet workbook with all classes &amp; master grid</p>
                                                </div>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateMasterTeacherPDFBooklet(exportGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-purple-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 group-hover:bg-purple-100 dark:group-hover:bg-purple-900/60 transition-colors mt-0.5">
                                                    <FileText size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Faculty PDF Booklet</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 font-bold">All Teachers</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Every teacher&apos;s personal timetable in one paginated PDF</p>
                                                </div>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateExcelWorkbook(exportGrid, 'TEACHERS', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-purple-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 group-hover:bg-purple-100 dark:group-hover:bg-purple-900/60 transition-colors mt-0.5">
                                                    <Users size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Faculty Excel (.xlsx)</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 font-bold">All Teachers</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Individual teaching schedules for every staff member</p>
                                                </div>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateAllTeachersCSV(exportGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-purple-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 group-hover:bg-purple-100 dark:group-hover:bg-purple-900/60 transition-colors mt-0.5">
                                                    <ClipboardList size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Faculty CSV Spreadsheet</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 font-bold">All Teachers</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Universal spreadsheet containing every teacher&apos;s timetable</p>
                                                </div>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateAllClassesCSV(exportGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-3 text-left hover:bg-blue-50/80 dark:hover:bg-slate-800 transition-colors flex items-start gap-3 group"
                                            >
                                                <div className="p-2 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 group-hover:bg-blue-100 dark:group-hover:bg-blue-900/60 transition-colors mt-0.5">
                                                    <ClipboardList size={18} />
                                                </div>
                                                <div>
                                                    <div className="font-bold text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                                                        <span>Master CSV Spreadsheet</span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold">All Classes</span>
                                                    </div>
                                                    <p className="text-xs text-slate-500 dark:text-slate-400">Universal comma-separated spreadsheet of all classes</p>
                                                </div>
                                            </button>

                                            <div className="my-1 border-t border-slate-100 dark:border-slate-800"></div>

                                            <div className="px-4 py-1.5">
                                                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">Single Class Export ({classes.find(c => c.id === selectedClassId)?.name || selectedClassId})</div>
                                            </div>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generatePDF(exportGrid, selectedClassId, 'CLASS', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-3 text-slate-700 dark:text-slate-200"
                                            >
                                                <Printer size={16} className="text-indigo-600 dark:text-indigo-400" />
                                                <span className="text-xs font-semibold">Print / PDF (Current Class Only)</span>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    generateEntityCSV(exportGrid, selectedClassId, 'CLASS', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                }}
                                                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-3 text-slate-700 dark:text-slate-200"
                                            >
                                                <ClipboardList size={16} className="text-blue-600 dark:text-blue-400" />
                                                <span className="text-xs font-semibold">Download CSV (Current Class Only)</span>
                                            </button>

                                            <button
                                                onClick={() => {
                                                    setShowExportMenu(false);
                                                    handleSaveAsPNG();
                                                }}
                                                className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-3 text-slate-700 dark:text-slate-200"
                                            >
                                                <Image size={16} className="text-slate-600 dark:text-slate-400" />
                                                <span className="text-xs font-semibold">Save Image (PNG Snapshot)</span>
                                            </button>
                                        </div>
                                        );
                                    })()}
                                </div>
                                {generationLogs.length > 0 && (
                                    <button 
                                        onClick={() => setShowGenReport(true)} 
                                        className="w-full sm:w-auto px-4 py-3 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-sm font-bold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-all flex items-center justify-center gap-2"
                                        title="View Generation Logs"
                                    >
                                        <FileText size={18}/>
                                    </button>
                                )}
                             </div>
                        </div>

                        {/* REASONING & QUALITY DIAGNOSTIC BANNER */}
                        {reasoningReport && (
                            <div className="bg-slate-900 text-white p-6 rounded-2xl shadow-sm border border-slate-800">
                                <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                                    <div className="flex items-center gap-4">
                                        <div className="w-16 h-16 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300 font-black text-2xl">
                                            {reasoningReport.score}
                                        </div>
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <h4 className="font-extrabold text-lg text-white">Algorithm Efficiency & Reasoning</h4>
                                                <span className="text-[10px] font-bold bg-indigo-500/30 text-indigo-200 px-2.5 py-0.5 rounded-full border border-indigo-400/30">
                                                    {(reasoningReport.goal || optimizationGoal || 'BALANCED').replace('_', ' ')}
                                                </span>
                                                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                                                    reasoningReport.distributionMode === 'EVEN_RANDOM'
                                                        ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/40'
                                                        : 'bg-blue-500/25 text-blue-200 border-blue-400/40'
                                                }`}>
                                                    {reasoningReport.distributionMode === 'EVEN_RANDOM' ? 'Even Random Mix Brain' : 'Core Morning Brain'}
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-300 mt-1">
                                                Solver executed {(reasoningReport.iterations || 0).toLocaleString()} backtracks over {reasoningReport.executionTimeMs || 0}ms.{' '}
                                                {reasoningReport.distributionMode === 'EVEN_RANDOM'
                                                    ? `Time-Band Evenness: ${reasoningReport.evennessScore ?? 100}%`
                                                    : `Core Morning Ratio: ${reasoningReport.morningCoreRatio}%`}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap gap-2">
                                        {reasoningReport.recommendations?.map((rec, i) => (
                                            <div key={i} className="text-xs bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700 text-slate-200">
                                                💡 {rec}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* AI AUDIT RESULT BANNER */}
                        {aiAuditResult && (
                            <div className="bg-white dark:bg-slate-900 border border-indigo-100 dark:border-indigo-800/60 p-6 rounded-2xl shadow-sm space-y-4">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl">
                                            <Sparkles size={20} />
                                        </div>
                                        <div>
                                            <h4 className="font-extrabold text-slate-900 dark:text-white">Gemini AI Pedagogical Schedule Audit</h4>
                                            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                                Pedagogical Score: <strong className="text-indigo-600 dark:text-indigo-400 font-black">{aiAuditResult.pedagogicalScore ?? 85}/100</strong> | Fairness: <strong className="text-emerald-600 dark:text-emerald-400 font-black">{aiAuditResult.fairnessScore ?? 88}/100</strong> | Fatigue Risk: <strong className="text-amber-600 dark:text-amber-400 font-bold">{aiAuditResult.fatigueRisk || 'LOW'}</strong>
                                            </p>
                                        </div>
                                    </div>
                                    <button onClick={() => setAiAuditResult(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                                        <X size={18} />
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                                    <div className="p-4 bg-emerald-50/60 dark:bg-emerald-950/40 rounded-2xl border border-emerald-100 dark:border-emerald-800/60">
                                        <div className="font-bold text-emerald-800 dark:text-emerald-300 mb-2">Pedagogical Strengths</div>
                                        <ul className="space-y-1 text-emerald-700 dark:text-emerald-200">
                                            {aiAuditResult.strengths?.map((s: string, i: number) => (
                                                <li key={i}>• {s}</li>
                                            ))}
                                        </ul>
                                    </div>
                                    <div className="p-4 bg-amber-50/60 dark:bg-amber-950/40 rounded-2xl border border-amber-100 dark:border-amber-800/60">
                                        <div className="font-bold text-amber-800 dark:text-amber-300 mb-2">Actionable Fixes & Weaknesses</div>
                                        <ul className="space-y-1 text-amber-700 dark:text-amber-200">
                                            {aiAuditResult.actionableFixes?.map((r: string, i: number) => (
                                                <li key={i}>• {r}</li>
                                            ))}
                                            {aiAuditResult.weaknesses?.map((w: string, i: number) => (
                                                <li key={`w-${i}`}>• {w}</li>
                                            ))}
                                        </ul>
                                    </div>
                                </div>
                            </div>
                        )}

                        {isGenerating && (
                            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
                                <div className="flex justify-between text-sm font-medium text-slate-600 dark:text-slate-300">
                                    <span>{generationStatus || 'Preparing to generate...'}</span>
                                    <span>{Math.round(generationProgress)}%</span>
                                </div>
                                <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-2.5 overflow-hidden">
                                    <div 
                                        className="bg-blue-600 h-2.5 rounded-full transition-all duration-300 ease-out" 
                                        style={{ width: `${generationProgress}%` }}
                                    ></div>
                                </div>
                                <p className="text-xs text-slate-400 text-center">
                                    This may take up to 2.5 minutes depending on the complexity of constraints.
                                </p>
                            </div>
                        )}

                        <div ref={timetableRef} className="bg-white dark:bg-slate-900 p-4 md:p-8 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 min-h-[600px]">
                             <div className="flex flex-col md:flex-row md:justify-between md:items-end gap-4 mb-6 pb-4 border-b border-slate-100 dark:border-slate-800">
                                <div>
                                    <h3 className="font-black text-xl md:text-2xl text-slate-800 dark:text-white uppercase tracking-tight">{classes.find(c=>c.id===selectedClassId)?.name}</h3>
                                    <p className="text-slate-400 text-sm font-medium">Master Schedule • {settings.currentSession} • {settings.currentTerm}</p>
                                </div>
                                <div className="flex items-center gap-3">
                                    {jambConfig.enabled && (
                                        <button
                                            type="button"
                                            data-export-hide="true"
                                            onClick={() => setShowJambOverlay(prev => !prev)}
                                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                                showJambOverlay
                                                    ? 'bg-violet-600 border-violet-600 text-white'
                                                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                            }`}
                                        >
                                            <GraduationCap size={14} />
                                            <span>{showJambOverlay ? 'JAMB Shown' : 'Show JAMB'}</span>
                                        </button>
                                    )}
                                    <div className="text-left md:text-right hidden md:block">
                                        <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">Last Updated</div>
                                        <div className="font-mono text-sm text-slate-600 dark:text-slate-300">{new Date().toLocaleDateString()}</div>
                                    </div>
                                </div>
                             </div>

                             {/* Always render grid container, check validity inside TimetableGrid or just pass empty object */}
                             {currentDisplayGrid || classes.length > 0 ? (
                                 <TimetableGrid 
                                    timetable={currentDisplayGrid || {}} 
                                    classId={selectedClassId} 
                                    isEditable={currentUser.tier !== 'SUPPORT_ADMIN'} 
                                    onCellClick={handleCellClick} 
                                    teachers={teachers}
                                    rooms={rooms}
                                    subjects={subjects}
                                    settings={settings}
                                    themeVariant={isDark ? 'dark_cyan' : 'light'}
                                 />
                             ) : (
                                 <div className="h-96 flex flex-col items-center justify-center text-slate-400 border-2 border-dashed border-slate-100 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-900/50">
                                     <div className="w-20 h-20 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center mb-6">
                                        <Calendar size={32} className="opacity-40"/>
                                     </div>
                                     <p className="font-bold text-lg text-slate-600 dark:text-slate-300">No classes found.</p>
                                     <p className="text-sm mt-2 opacity-70 max-w-xs text-center">Add classes in the 'Classes' tab to start generating a timetable.</p>
                                 </div>
                             )}
                        </div>
                            </>
                        )}
                    </div>
                    );
                })()}

                {/* CLASSES VIEW */}
                {activeView === 'CLASSES' && (
                    <div className="space-y-8 animate-in fade-in duration-500">
                        {(() => {
                            const juniorClasses = classes.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR');
                            const seniorClasses = classes.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'SENIOR');
                            const juniorSubjects = subjects.filter(s => (s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR');
                            const seniorSubjects = subjects.filter(s => (s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'SENIOR');

                            const displayedClasses = classFilterTab === 'ALL' 
                                ? classes 
                                : (classFilterTab === 'JUNIOR' ? juniorClasses : seniorClasses);

                            return (
                                <>
                                    {/* Header & Controls */}
                                    <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4 bg-white dark:bg-slate-900 p-4 sm:p-6 md:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                                        <div>
                                            <div className="flex items-center gap-3 mb-1">
                                                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold shrink-0">
                                                    <GraduationCap size={22} />
                                                </div>
                                                <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">Academic Classes</h2>
                                            </div>
                                            <p className="text-slate-500 dark:text-slate-400 text-sm">
                                                Create and manage Junior and Senior class streams separately. Each inherits its tier curriculum automatically.
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-3 flex-wrap">
                                            <button 
                                                onClick={() => { 
                                                    setModalType('CLASS'); 
                                                    setEntityForm({ level: 'JUNIOR' }); 
                                                }} 
                                                className="px-4 sm:px-5 py-2.5 sm:py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm hover:bg-blue-700 transition-all text-xs sm:text-sm"
                                            >
                                                <Plus size={16}/> Add Junior Class
                                            </button>
                                            <button 
                                                onClick={() => { 
                                                    setModalType('CLASS'); 
                                                    setEntityForm({ level: 'SENIOR' }); 
                                                }} 
                                                className="px-4 sm:px-5 py-2.5 sm:py-3 bg-purple-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm hover:bg-purple-700 transition-all text-xs sm:text-sm"
                                            >
                                                <Plus size={16}/> Add Senior Class
                                            </button>
                                        </div>
                                    </div>

                                    {/* Filter Tabs */}
                                    <div className="flex flex-wrap items-center gap-2 bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl w-full sm:w-fit border border-transparent dark:border-slate-800">
                                        <button 
                                            onClick={() => setClassFilterTab('ALL')}
                                            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                                                classFilterTab === 'ALL' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                            }`}
                                        >
                                            All Classes ({classes.length})
                                        </button>
                                        <button 
                                            onClick={() => setClassFilterTab('JUNIOR')}
                                            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                                classFilterTab === 'JUNIOR' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                            }`}
                                        >
                                            <span>🎓 Junior Classes</span>
                                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] ${classFilterTab === 'JUNIOR' ? 'bg-blue-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{juniorClasses.length}</span>
                                        </button>
                                        <button 
                                            onClick={() => setClassFilterTab('SENIOR')}
                                            className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                                                classFilterTab === 'SENIOR' ? 'bg-purple-600 text-white shadow-xs' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                            }`}
                                        >
                                            <span>🏛️ Senior Classes</span>
                                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] ${classFilterTab === 'SENIOR' ? 'bg-purple-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>{seniorClasses.length}</span>
                                        </button>
                                    </div>

                                    {/* Grid of Classes */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-5">
                                        {displayedClasses.map(c => {
                                            const isJunior = (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR';
                                            const tierSubjects = getEligibleSubjectsForClass(c, subjects);
                                            const tierPeriods = tierSubjects.reduce((sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 0), 0);
                                            const formTeacher = teachers.find(t => t.id === c.assignedTeacherId);

                                            return (
                                                <div 
                                                    key={c.id} 
                                                    className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md transition-all group flex flex-col justify-between"
                                                >
                                                    <div>
                                                        <div className="flex justify-between items-start mb-3">
                                                            <div className={`p-3 rounded-xl ${isJunior ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400' : 'bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400'}`}>
                                                                <GraduationCap size={20} />
                                                            </div>
                                                            <div className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity bg-white dark:bg-slate-800 rounded-lg p-1 border border-slate-100 dark:border-slate-700">
                                                                <button onClick={() => openEditModal('CLASS', c)} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"><Pencil size={14}/></button>
                                                                <button onClick={() => requestDelete('CLASS', c.id, c.name)} className="p-1.5 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-lg text-slate-400 hover:text-red-500 transition-colors"><Trash size={14}/></button>
                                                            </div>
                                                        </div>
                                                        
                                                        <h4 className="font-black text-xl text-slate-900 dark:text-white mb-1">{c.name}</h4>
                                                        
                                                        <div className="flex items-center gap-2 mb-3">
                                                            <span className={`text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full ${
                                                                isJunior ? 'bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300' : 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300'
                                                            }`}>
                                                                {isJunior ? 'Junior Stream' : 'Senior Stream'}
                                                            </span>
                                                        </div>

                                                        <div className="space-y-1.5 text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-100 dark:border-slate-800">
                                                            <div className="flex items-center justify-between">
                                                                <span>Auto Curriculum:</span>
                                                                <span className="font-bold text-slate-800 dark:text-slate-200">{tierSubjects.length} Subjects</span>
                                                            </div>
                                                            <div className="flex items-center justify-between">
                                                                <span>Total Slots Demand:</span>
                                                                <span className="font-bold text-slate-800 dark:text-slate-200">{tierPeriods} periods/wk</span>
                                                            </div>
                                                            {formTeacher && (
                                                                <div className="flex items-center justify-between pt-1">
                                                                    <span>Form Teacher:</span>
                                                                    <span className="font-bold text-slate-700 dark:text-slate-200 truncate max-w-[120px]">{formTeacher.name}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {displayedClasses.length === 0 && (
                                            <div className="col-span-full p-12 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-900/50 text-slate-400 font-medium">
                                                No classes found in this category. Click "+ Add Class" to manually register your academic streams.
                                            </div>
                                        )}
                                    </div>
                                </>
                            );
                        })()}
                    </div>
                )}

                {/* SUBJECTS/CURRICULUM VIEW */}
                {activeView === 'SUBJECTS' && (
                    <div className="space-y-8 animate-in fade-in duration-500">
                        {(() => {
                            const juniorSubjects = subjects.filter(s => (s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR');
                            const seniorSubjects = subjects.filter(s => (s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'SENIOR');

                            const juniorClasses = classes.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR');
                            const seniorClasses = classes.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'SENIOR');
                            const scienceClasses = seniorClasses.filter(c => getClassStream(c) === 'SCIENCE');
                            const bcClasses = seniorClasses.filter(c => getClassStream(c) === 'BC');

                            const scienceSubjects = scienceClasses.length > 0
                                ? seniorSubjects.filter(s => scienceClasses.some(c => isSubjectEligibleForClass(s, c)))
                                : seniorSubjects.filter(s => s.stream === 'SCIENCE' || s.stream === 'ALL' || !s.stream || s.category === 'SSS_SCIENCE' || s.id.endsWith('_sci'));
                            const bcSubjects = bcClasses.length > 0
                                ? seniorSubjects.filter(s => bcClasses.some(c => isSubjectEligibleForClass(s, c)))
                                : seniorSubjects.filter(s => s.stream === 'BC' || s.stream === 'ALL' || !s.stream || s.category === 'SSS_BC' || s.id.endsWith('_bc'));

                            const teachingCapacity = TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;
                            const gridTotalSlots = TIMETABLE_CONFIG.TOTAL_GRID_SLOTS;

                            const activeSubjects = curriculumLevelTab === 'JUNIOR' 
                                ? juniorSubjects 
                                : curriculumSeniorStreamTab === 'SCIENCE' 
                                    ? scienceSubjects 
                                    : curriculumSeniorStreamTab === 'BC' 
                                        ? bcSubjects 
                                        : seniorSubjects;

                            const activeClasses = curriculumLevelTab === 'JUNIOR' 
                                ? juniorClasses 
                                : curriculumSeniorStreamTab === 'SCIENCE' 
                                    ? scienceClasses 
                                    : curriculumSeniorStreamTab === 'BC' 
                                        ? bcClasses 
                                        : seniorClasses;

                            const cohortSummary = computeClassesWeeklyLoadSummary(activeClasses, subjects, teachingCapacity);
                            const hasClassTargets = activeClasses.length > 0;
                            const assignedSlots = hasClassTargets
                                ? cohortSummary.maxAssigned
                                : activeSubjects.reduce((sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 0), 0);
                            const minAssignedSlots = hasClassTargets ? cohortSummary.minAssigned : assignedSlots;
                            const remainingSlots = teachingCapacity - assignedSlots;
                            const isOverallocated = remainingSlots < 0;
                            const isBalanced = remainingSlots >= 0 && remainingSlots <= 2;

                            return (
                                <>
                                    {/* Header & Action Controls */}
                                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6 bg-white dark:bg-slate-900 p-4 sm:p-6 md:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                                        <div>
                                            <div className="flex items-center gap-3 mb-1">
                                                <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold shrink-0">
                                                    <BookOpen size={22} />
                                                </div>
                                                <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">Curriculum & Subject Timetable Slots</h2>
                                            </div>
                                            <p className="text-slate-500 dark:text-slate-400 text-sm">
                                                Configure subjects, weekly periods, and optional specific class targeting (e.g. JSS 2 &amp; 3 BST or SS3 JAMB classes).
                                            </p>
                                        </div>

                                        <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
                                            <button 
                                                onClick={() => runLightningAIAnalysis(curriculumLevelTab)} 
                                                disabled={isAiAnalyzingTier}
                                                className="px-4 sm:px-5 py-2.5 sm:py-3 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-all text-xs sm:text-sm"
                                            >
                                                {isAiAnalyzingTier ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} className="fill-white" />}
                                                <span>⚡ Analyze with AI</span>
                                            </button>

                                            <button 
                                                onClick={() => { 
                                                    setModalType('SUBJECT'); 
                                                    setEntityForm({ 
                                                        level: curriculumLevelTab, 
                                                        stream: curriculumLevelTab === 'SENIOR' ? curriculumSeniorStreamTab : 'ALL',
                                                        defaultPeriodCount: 4, 
                                                        maxPerDay: 1, 
                                                        isCore: 'true',
                                                        targetScopeMode: 'ALL',
                                                        eligibleClassIds: undefined
                                                    }); 
                                                }} 
                                                className="px-4 sm:px-5 py-2.5 sm:py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm hover:bg-blue-700 transition-all text-xs sm:text-sm"
                                            >
                                                <Plus size={16}/> Add {curriculumLevelTab === 'JUNIOR' ? 'Junior' : curriculumSeniorStreamTab === 'SCIENCE' ? 'Science' : curriculumSeniorStreamTab === 'BC' ? 'Commercial' : 'Senior'} Subject
                                            </button>
                                        </div>
                                    </div>

                                    {/* Tier Switcher Tabs */}
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                                        <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl w-full sm:w-fit flex-wrap border border-transparent dark:border-slate-800">
                                            <button 
                                                onClick={() => setCurriculumLevelTab('JUNIOR')}
                                                className={`px-4 sm:px-5 py-2.5 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                                                    curriculumLevelTab === 'JUNIOR' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                                }`}
                                            >
                                                <span>🎓 Junior School Subjects</span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] ${curriculumLevelTab === 'JUNIOR' ? 'bg-blue-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}>
                                                    {juniorSubjects.length}
                                                </span>
                                            </button>

                                            <button 
                                                onClick={() => setCurriculumLevelTab('SENIOR')}
                                                className={`px-4 sm:px-5 py-2.5 rounded-xl text-xs font-extrabold transition-all flex items-center gap-2 ${
                                                    curriculumLevelTab === 'SENIOR' ? 'bg-purple-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                                }`}
                                            >
                                                <span>🏛️ Senior School Subjects</span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] ${curriculumLevelTab === 'SENIOR' ? 'bg-purple-700 text-white' : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'}`}>
                                                    {seniorSubjects.length}
                                                </span>
                                            </button>
                                        </div>

                                        <div className="text-xs font-bold text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-2 rounded-xl">
                                            Applies to: <span className="text-slate-800 dark:text-slate-100">{activeClasses.length} {curriculumLevelTab === 'JUNIOR' ? 'Junior' : curriculumSeniorStreamTab === 'SCIENCE' ? 'Science' : curriculumSeniorStreamTab === 'BC' ? 'Commercial' : 'Senior'} Classes</span>
                                        </div>
                                    </div>

                                    {/* Senior School Stream Sub-Tabs */}
                                    {curriculumLevelTab === 'SENIOR' && (
                                        <div className="flex items-center gap-2 bg-purple-50/70 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-800/60 p-1.5 rounded-2xl w-full sm:w-fit flex-wrap">
                                            <button 
                                                onClick={() => setCurriculumSeniorStreamTab('SCIENCE')}
                                                className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex flex-wrap items-center gap-2 text-left ${
                                                    curriculumSeniorStreamTab === 'SCIENCE' ? 'bg-purple-700 text-white shadow-xs' : 'text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                                                }`}
                                            >
                                                <span>🔬 Science Stream (SS1A1–SS3A2)</span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] ${curriculumSeniorStreamTab === 'SCIENCE' ? 'bg-purple-800 text-white' : 'bg-purple-200 dark:bg-purple-900/70 text-purple-800 dark:text-purple-200'}`}>
                                                    {scienceSubjects.length} subjects
                                                </span>
                                            </button>

                                            <button 
                                                onClick={() => setCurriculumSeniorStreamTab('BC')}
                                                className={`px-3.5 sm:px-4 py-2 rounded-xl text-xs font-extrabold transition-all flex flex-wrap items-center gap-2 text-left ${
                                                    curriculumSeniorStreamTab === 'BC' ? 'bg-purple-700 text-white shadow-xs' : 'text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                                                }`}
                                            >
                                                <span>💼 Commercial / BC Stream (SS1BC–SS3BC)</span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] ${curriculumSeniorStreamTab === 'BC' ? 'bg-purple-800 text-white' : 'bg-purple-200 dark:bg-purple-900/70 text-purple-800 dark:text-purple-200'}`}>
                                                    {bcSubjects.length} subjects
                                                </span>
                                            </button>

                                            <button 
                                                onClick={() => setCurriculumSeniorStreamTab('ALL')}
                                                className={`px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                                                    curriculumSeniorStreamTab === 'ALL' ? 'bg-purple-700 text-white' : 'text-purple-700 dark:text-purple-300 hover:bg-purple-100 dark:hover:bg-purple-900/40'
                                                }`}
                                            >
                                                All Senior ({seniorSubjects.length})
                                            </button>
                                        </div>
                                    )}

                                    {/* TIMETABLE SLOT BUDGET & REMAINING SPACES METER */}
                                    <div className={`p-4 sm:p-6 rounded-2xl border transition-all ${
                                        isOverallocated 
                                            ? 'bg-rose-50/70 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 ring-2 ring-rose-200/50 dark:ring-rose-900/50' 
                                            : isBalanced 
                                                ? 'bg-emerald-50/70 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800/70' 
                                                : 'bg-blue-50/70 dark:bg-blue-950/35 border-blue-200 dark:border-blue-800/70'
                                    }`}>
                                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
                                            <div>
                                                <div className="flex items-center gap-2 mb-1 flex-wrap">
                                                    <h3 className="font-black text-slate-900 dark:text-white text-base sm:text-lg">
                                                        {curriculumLevelTab === 'JUNIOR' ? 'Junior School' : curriculumSeniorStreamTab === 'SCIENCE' ? 'Senior Science Stream' : curriculumSeniorStreamTab === 'BC' ? 'Senior Commercial / BC Stream' : 'Senior School (Peak Class)'} Timetable Slot Budget
                                                    </h3>
                                                    {isOverallocated ? (
                                                        <span className="bg-rose-600 text-white text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full">
                                                            ⚠️ Overallocated
                                                        </span>
                                                    ) : isBalanced ? (
                                                        <span className="bg-emerald-600 text-white text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full">
                                                            ✅ Perfectly Balanced
                                                        </span>
                                                    ) : (
                                                        <span className="bg-blue-600 text-white text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full">
                                                            {remainingSlots} Spaces Left
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-slate-600 dark:text-slate-300">
                                                    Instructional capacity: <strong className="text-slate-900 dark:text-white">{teachingCapacity} teaching periods</strong> (+ 2 reserved Friday Worship periods = {gridTotalSlots} total timetable slots).
                                                    {cohortSummary.hasVariance
                                                        ? ' Different classes in this tab have custom class-specific subject allocations.'
                                                        : ' Each class timetable follows this exact curriculum frequency.'}
                                                </p>
                                            </div>

                                            <div className="flex flex-wrap items-center justify-around sm:justify-start gap-3 sm:gap-4 bg-white dark:bg-slate-900 px-3.5 sm:px-5 py-3 rounded-xl border border-slate-200 dark:border-slate-700 w-full md:w-auto shrink-0">
                                                <div className="text-center">
                                                    <div className="text-[10px] font-bold text-slate-400 uppercase">Teaching Slots</div>
                                                    <div className="font-black text-slate-800 dark:text-slate-100 text-lg">{teachingCapacity}</div>
                                                </div>
                                                <div className="hidden sm:block w-px h-8 bg-slate-200 dark:bg-slate-700" />
                                                <div className="text-center">
                                                    <div className="text-[10px] font-bold text-slate-400 uppercase">{cohortSummary.hasVariance ? 'Class Range' : 'Assigned Slots'}</div>
                                                    <div className={`font-black text-lg ${isOverallocated ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`}>
                                                        {cohortSummary.hasVariance ? `${minAssignedSlots}–${assignedSlots}` : assignedSlots}
                                                    </div>
                                                </div>
                                                <div className="hidden sm:block w-px h-8 bg-slate-200 dark:bg-slate-700" />
                                                <div className="text-center">
                                                    <div className="text-[10px] font-bold text-slate-400 uppercase">{cohortSummary.hasVariance ? 'Min Spaces Left' : 'Spaces Left'}</div>
                                                    <div className={`font-black text-lg ${isOverallocated ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                                        {remainingSlots}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Per-cohort breakdown when classes differ (e.g. BST on JSS2-3, JAMB on SS3) */}
                                        {cohortSummary.hasVariance && cohortSummary.groups.length > 1 && (
                                            <div className="mb-3 flex flex-wrap gap-2">
                                                {cohortSummary.groups.map((grp, gIdx) => (
                                                    <span
                                                        key={gIdx}
                                                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg border ${
                                                            grp.remaining < 0
                                                                ? 'bg-rose-100/80 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200 border-rose-300 dark:border-rose-800'
                                                                : 'bg-white/80 dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                                        }`}
                                                    >
                                                        {grp.label}: {grp.periods}/{teachingCapacity} ({grp.remaining >= 0 ? `${grp.remaining} left` : `${Math.abs(grp.remaining)} over`})
                                                    </span>
                                                ))}
                                            </div>
                                        )}

                                        {/* Progress Bar Visualizer */}
                                        <div className="space-y-1.5">
                                            <div className="w-full h-3 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden flex">
                                                <div 
                                                    className={`h-full transition-all duration-500 ${
                                                        isOverallocated 
                                                            ? 'bg-rose-500' 
                                                            : isBalanced 
                                                                ? 'bg-emerald-500' 
                                                                : 'bg-blue-600'
                                                    }`} 
                                                    style={{ width: `${Math.min(100, (assignedSlots / teachingCapacity) * 100)}%` }} 
                                                />
                                            </div>
                                            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                                <span>0 periods</span>
                                                <span>
                                                    {isOverallocated 
                                                        ? `${assignedSlots}/${teachingCapacity} peak slots (${Math.abs(remainingSlots)} slots excess)`
                                                        : `${assignedSlots}/${teachingCapacity} slots (${remainingSlots} slots remaining for subjects assigning)`
                                                    }
                                                </span>
                                                <span>{teachingCapacity} teaching slots (+ 2 Worship)</span>
                                            </div>
                                        </div>

                                        {/* Warning Banner if Overallocated */}
                                        {isOverallocated && (
                                            <div className="mt-4 p-4 bg-rose-100/90 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                                <div className="flex items-center gap-3">
                                                    <AlertTriangle size={20} className="text-rose-600 dark:text-rose-400 shrink-0" />
                                                    <p className="text-xs text-rose-900 dark:text-rose-200 font-bold">
                                                        Overallocated by {Math.abs(remainingSlots)} spaces! A class in this group requires {assignedSlots} periods for {teachingCapacity} spaces. AI can help rebalance this.
                                                    </p>
                                                </div>
                                                <button 
                                                    onClick={() => runLightningAIAnalysis(curriculumLevelTab)} 
                                                    className="px-4 py-2 bg-rose-600 text-white font-black text-xs rounded-xl hover:bg-rose-700 transition shadow-xs shrink-0 flex items-center justify-center gap-1.5"
                                                >
                                                    <Zap size={14} className="fill-white" /> Fix with AI
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    {/* Subjects Cards Grid */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                                        {activeSubjects.map(s => {
                                            const preferredTeacher = teachers.find(t => t.id === s.preferredTeacherId);
                                            const timesPerWeek = s.defaultPeriodCount || s.periodsPerWeek || 3;
                                            const maxPerDay = s.maxPerDay || 1;

                                            return (
                                                <div 
                                                    key={s.id} 
                                                    className="p-4 sm:p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 shadow-xs hover:shadow-md transition-all group flex flex-col justify-between h-full"
                                                >
                                                    <div>
                                                        <div className="flex justify-between items-start gap-2 mb-3">
                                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                                <span className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold uppercase tracking-wider ${
                                                                    s.isCore ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700'
                                                                }`}>
                                                                    {s.isCore ? 'Core Subject' : 'Elective'}
                                                                </span>
                                                                {s.code && (
                                                                    <span className="text-[10px] font-mono font-bold text-slate-400 bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 rounded border border-slate-100 dark:border-slate-700">
                                                                        {s.code}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity bg-white dark:bg-slate-800 rounded-lg p-1 border border-slate-100 dark:border-slate-700 shrink-0">
                                                                <button onClick={() => openEditModal('SUBJECT', s)} className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"><Pencil size={14}/></button>
                                                                <button onClick={() => requestDelete('SUBJECT', s.id, s.name)} className="p-1.5 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-lg text-slate-400 hover:text-red-500 transition-colors"><Trash size={14}/></button>
                                                            </div>
                                                        </div>

                                                        <h4 className="font-extrabold text-slate-900 dark:text-white mb-2 line-clamp-2 text-lg">{s.name}</h4>

                                                        <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300 font-medium">
                                                            <div className="flex items-center gap-2">
                                                                <Clock size={14} className="text-blue-500 shrink-0"/> 
                                                                <span><strong className="text-slate-900 dark:text-white">{timesPerWeek}</strong> times a week ({timesPerWeek} periods)</span>
                                                            </div>
                                                            <div className="flex items-center gap-2">
                                                                <CalendarRange size={14} className="text-slate-400 shrink-0"/> 
                                                                <span>Max <strong className="text-slate-800 dark:text-slate-100">{maxPerDay}</strong> period{maxPerDay > 1 ? 's' : ''}/day</span>
                                                            </div>
                                                            {getMaxTeachersPerSubjectSlot(s) >= 2 && (
                                                                <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-semibold">
                                                                    <Users size={14} className="shrink-0" />
                                                                    <span>Up to <strong>{getMaxTeachersPerSubjectSlot(s)}</strong> teachers per class</span>
                                                                </div>
                                                            )}
                                                            {preferredTeacher && (
                                                                <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 text-[11px] pt-1">
                                                                    <Users size={12} className="text-slate-400 shrink-0" />
                                                                    <span className="truncate">Teacher: {preferredTeacher.name}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                                                        <span className={s.eligibleClassIds && s.eligibleClassIds.length > 0 ? 'font-bold text-indigo-600 dark:text-indigo-400 truncate' : 'truncate'}>
                                                            Applies to: {formatSubjectScopeLabel(s, classes)}
                                                        </span>
                                                        <span className="font-bold text-slate-500 dark:text-slate-400 shrink-0">{timesPerWeek} / {teachingCapacity} slots</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                        {activeSubjects.length === 0 && (
                                            <div className="col-span-full p-12 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-900/50 text-slate-400 font-medium">
                                                No {(curriculumLevelTab || 'junior').toLowerCase()} subjects created yet. Click "+ Add Subject" to manually configure your curriculum.
                                            </div>
                                        )}
                                    </div>
                                </>
                            );
                        })()}
                    </div>
                )}
                 {/* TEACHERS */}
                {activeView === 'TEACHERS' && (
                    <div className="space-y-6 animate-in fade-in duration-500">
                        <div className="flex flex-col md:flex-row md:justify-between md:items-center gap-4">
                            <div>
                                <h2 className="text-2xl font-black text-slate-800 dark:text-white">Faculty Management</h2>
                                <p className="text-slate-500 dark:text-slate-400">Manage teachers and their assignments.</p>
                            </div>
                            <div className="flex flex-col sm:flex-row gap-3 w-full md:w-auto">
                                <div className="relative flex-1 md:w-72">
                                    <div className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"><Search size={18}/></div>
                                    <input 
                                        className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all" 
                                        placeholder="Search Teachers..." 
                                        value={searchTerm} 
                                        onChange={e=>setSearchTerm(e.target.value)}
                                    />
                                </div>
                                {teachers.length > 0 && (
                                    <div className="relative w-full sm:w-auto" ref={facultyExportMenuRef}>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const facultyGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : (grid || draftGrid);
                                                if (!facultyGrid) {
                                                    showToast('Generate or publish a timetable first before downloading.', 'INFO');
                                                    return;
                                                }
                                                setShowFacultyExportMenu(prev => !prev);
                                            }}
                                            className="px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-all whitespace-nowrap w-full sm:w-auto"
                                            title="Download All Teachers' Timetables"
                                        >
                                            <Download size={18} />
                                            <span>Download Timetables</span>
                                            <ChevronDown size={15} className={showFacultyExportMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
                                        </button>
                                        {showFacultyExportMenu && (() => {
                                            const facultyGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : (grid || draftGrid) || {};
                                            return (
                                                <div className="absolute left-0 sm:left-auto right-0 mt-2 w-full sm:w-64 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 py-2 z-50">
                                                    <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                        All Faculty Export
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowFacultyExportMenu(false);
                                                            generateMasterTeacherPDFBooklet(facultyGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                        }}
                                                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                    >
                                                        <FileText size={15} className="text-rose-500 shrink-0" />
                                                        <span>Faculty PDF Booklet</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowFacultyExportMenu(false);
                                                            generateExcelWorkbook(facultyGrid, 'TEACHERS', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                        }}
                                                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                    >
                                                        <Download size={15} className="text-emerald-500 shrink-0" />
                                                        <span>Faculty Excel (.xlsx)</span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowFacultyExportMenu(false);
                                                            generateAllTeachersCSV(facultyGrid, settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                        }}
                                                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                    >
                                                        <ClipboardList size={15} className="text-blue-500 shrink-0" />
                                                        <span>Faculty CSV (All Teachers)</span>
                                                    </button>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}
                                <button onClick={() => { setModalType('TEACHER'); setEntityForm({}); }} className="px-6 py-3 bg-blue-600 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm hover:bg-blue-700 transition-all whitespace-nowrap w-full sm:w-auto"><Plus size={18}/> Add Teacher</button>
                                <button 
                                    onClick={handleClearTeachers} 
                                    disabled={isClearing}
                                    className={`px-6 py-3 bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 border border-red-100 dark:border-red-900/60 rounded-xl font-bold flex items-center justify-center gap-2 hover:bg-red-100 dark:hover:bg-red-900/50 transition-all whitespace-nowrap w-full sm:w-auto ${isClearing ? 'opacity-50 cursor-not-allowed' : ''}`}
                                >
                                    {isClearing ? <Loader2 className="animate-spin" size={18}/> : <Trash2 size={18}/>}
                                    {isClearing ? 'Clearing...' : 'Clear All'}
                                </button>
                            </div>
                        </div>

                        {/* Anti-Imposter Faculty Approvals Section */}
                        {pendingTeachers.length > 0 && (
                            <div className="bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-2xl p-6 shadow-xs">
                                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-black">
                                            <ShieldCheck size={22} />
                                        </div>
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <h3 className="font-black text-slate-900 dark:text-white text-lg">Staff Verification & Anti-Imposter Protection</h3>
                                                <span className="bg-blue-600 text-white font-black text-xs px-2.5 py-0.5 rounded-full shadow-xs">
                                                    {pendingTeachers.length} Pending
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                                                These educators created accounts for your school. Verify their credentials to confirm they are official faculty and not imposters.
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {pendingTeachers.map((t) => (
                                        <div key={t.id} className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-blue-100 dark:border-slate-800 shadow-md flex flex-col justify-between hover:border-blue-300 dark:hover:border-blue-600 transition">
                                            <div>
                                                <div className="flex items-start justify-between gap-2 mb-2">
                                                    <div>
                                                        <h4 className="font-extrabold text-slate-900 dark:text-white text-base">{t.name}</h4>
                                                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400">@{t.username}</p>
                                                    </div>
                                                    <span className="text-[10px] uppercase font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800/70">
                                                        Awaiting Approval
                                                    </span>
                                                </div>
                                                {t.contactEmail && (
                                                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-2 truncate">📧 {t.contactEmail}</p>
                                                )}
                                                <p className="text-[11px] text-slate-400 mb-4">
                                                    Registration: {t.registeredAt ? new Date(t.registeredAt).toLocaleString() : 'Recently'}
                                                </p>
                                            </div>

                                            <div className="grid grid-cols-2 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                                                <button
                                                    onClick={() => handleApproveTeacher(t.id)}
                                                    className="py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-1.5"
                                                >
                                                    <CheckCircle size={14} /> Approve Staff
                                                </button>
                                                <button
                                                    onClick={() => handleRejectTeacher(t.id, 'Imposter flagged by administration')}
                                                    className="py-2.5 px-3 bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-600 dark:text-red-400 font-bold rounded-xl text-xs transition border border-red-200 dark:border-red-900/60 flex items-center justify-center gap-1.5"
                                                >
                                                    <X size={14} /> Deny Imposter
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                            {getFilteredList('TEACHERS').map((t: any) => (
                                <div key={t.id} onClick={() => setViewTeacher(t)} className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm hover:shadow-md transition-all cursor-pointer group relative">
                                     <div className="relative z-10 flex items-start gap-4">
                                        <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center font-bold text-slate-500 dark:text-slate-300 text-xl border-2 border-white dark:border-slate-700 shadow-sm group-hover:scale-105 transition-transform overflow-hidden shrink-0 relative">
                                            {(t.profilePicture || storage.getTeacherProfilePicture(t.id)) ? <img src={t.profilePicture || storage.getTeacherProfilePicture(t.id)} className="w-full h-full object-cover" referrerPolicy="no-referrer" /> : t.name.charAt(0)}
                                            {t.lastActive && Date.now() - t.lastActive < 120000 && (
                                                <div className="absolute bottom-0 right-0 w-4 h-4 bg-emerald-500 border-2 border-white dark:border-slate-800 rounded-full shadow-sm" title="Online now"></div>
                                            )}
                                        </div>
                                        <div className="flex-1 min-w-0 pr-28 sm:pr-0">
                                            <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">{t.name}</h3>
                                            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mb-3">@{t.username}</p>
                                            <div className="flex flex-wrap gap-2">
                                                <span className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 border border-slate-100 dark:border-slate-700">
                                                    <Book size={12}/> {t.subjectsTaught.length} Subjects
                                                </span>
                                                <span className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider flex items-center gap-1 border border-slate-100 dark:border-slate-700">
                                                    <GraduationCap size={12}/> {t.assignedClasses.length} Classes
                                                </span>
                                            </div>
                                        </div>
                                     </div>

                                     <div className="absolute top-4 right-4 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex gap-1 z-20">
                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                const targetGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : (grid || draftGrid);
                                                if (!targetGrid) {
                                                    showToast('Generate or publish a timetable first.', 'INFO');
                                                    return;
                                                }
                                                generatePDF(targetGrid, t.id, 'TEACHER', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                            }}
                                            className="p-2 bg-white dark:bg-slate-800 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-slate-700 rounded-lg transition-colors shadow-sm border border-slate-100 dark:border-slate-700"
                                            title="Download Teacher Timetable (PDF)"
                                        >
                                            <Download size={16}/>
                                        </button>
                                        <button onClick={(e) => { e.stopPropagation(); openEditModal('TEACHER', t); }} className="p-2 bg-white dark:bg-slate-800 text-blue-500 hover:bg-blue-50 dark:hover:bg-slate-700 rounded-lg transition-colors shadow-sm border border-slate-100 dark:border-slate-700" title="Edit"><Pencil size={16}/></button>
                                        <button onClick={(e) => { e.stopPropagation(); requestDelete('TEACHER', t.id, t.name); }} className="p-2 bg-white dark:bg-slate-800 text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-lg transition-colors shadow-sm border border-slate-100 dark:border-slate-700" title="Delete"><Trash size={16}/></button>
                                     </div>
                                </div>
                            ))}
                        </div>
                        
                        {getFilteredList('TEACHERS').length === 0 && (
                            <div className="p-16 text-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-900/50">
                                <div className="w-16 h-16 bg-slate-100 dark:bg-slate-800 rounded-full flex items-center justify-center mx-auto mb-4 text-slate-400">
                                    <Search size={24}/>
                                </div>
                                <h3 className="font-bold text-slate-600 dark:text-slate-300 text-lg">No teachers found</h3>
                                <p className="text-slate-400 text-sm">Try adjusting your search terms.</p>
                            </div>
                        )}
                    </div>
                )}
                {/* REQUESTS */}
                {activeView === 'REQUESTS' && (
                    <div className="space-y-6">
                         <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-6 min-h-[400px]">
                            {requests.length === 0 ? <div className="text-center text-slate-400 py-10">No pending requests</div> : (
                                <div className="space-y-4">
                                    {requests.map(r => (
                                        <div key={r.id} className="p-4 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 bg-slate-50 dark:bg-slate-800/70">
                                            <div className="min-w-0">
                                                <div className="font-bold text-slate-900 dark:text-white">{r.teacherName}</div>
                                                <div className="text-sm text-slate-500 dark:text-slate-400 break-words">{r.type}: {r.details}</div>
                                            </div>
                                            {r.status === 'PENDING' ? (
                                                <div className="flex gap-2 shrink-0">
                                                    <button onClick={() => handleRequestAction(r, 'APPROVED')} className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold">Approve</button>
                                                    <button onClick={() => handleRequestAction(r, 'REJECTED')} className="px-3 py-1.5 bg-red-500 text-white rounded-lg text-xs font-bold">Reject</button>
                                                </div>
                                            ) : (
                                                <span className={`self-start sm:self-auto text-xs font-bold px-3 py-1 rounded-full shrink-0 ${r.status==='APPROVED'?'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-300':'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-300'}`}>{r.status}</span>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                         </div>
                    </div>
                )}

                {/* ABSENCES & SUBSTITUTES VIEW */}
                {activeView === 'ABSENCES' && (
                    <div className="space-y-8 animate-in fade-in duration-300">
                        <div className="bg-white dark:bg-slate-900 p-4 sm:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
                            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mb-1">Teacher Absences & Substitutes</h2>
                            <p className="text-slate-500 dark:text-slate-400 text-sm mb-6">Review absence requests and assign substitutes.</p>

                            <div className="space-y-4">
                                {absences.length === 0 ? (
                                    <div className="text-center py-16 text-slate-400 bg-slate-50/50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
                                        No absence requests recorded.
                                    </div>
                                ) : (
                                    absences.map(abs => (
                                        <div key={abs.id} className="p-4 sm:p-6 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                                            <div>
                                                <div className="flex items-center gap-3 mb-1">
                                                    <h3 className="font-extrabold text-base text-slate-900 dark:text-white">{abs.teacherName}</h3>
                                                    <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                                                        abs.status === 'APPROVED' ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300' :
                                                        abs.status === 'REJECTED' ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300' :
                                                        'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                                    }`}>
                                                        {abs.status}
                                                    </span>
                                                </div>
                                                <p className="text-xs text-slate-600 dark:text-slate-300 mb-1">
                                                    <span className="font-bold">Dates:</span> {abs.startDate} to {abs.endDate}
                                                </p>
                                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                                    <span className="font-bold">Reason:</span> {abs.reason}
                                                </p>
                                            </div>

                                            {abs.status === 'PENDING' && (
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        onClick={() => handleApproveAbsence(abs.id)}
                                                        className="px-4 py-2 bg-emerald-600 text-white font-bold text-xs rounded-xl hover:bg-emerald-700 transition"
                                                    >
                                                        Approve
                                                    </button>
                                                    <button
                                                        onClick={() => handleRejectAbsence(abs.id)}
                                                        className="px-4 py-2 bg-rose-600 text-white font-bold text-xs rounded-xl hover:bg-rose-700 transition"
                                                    >
                                                        Reject
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* AUDIT TRAIL VIEW */}
                {activeView === 'AUDIT' && (
                    <div className="space-y-8 animate-in fade-in duration-300">
                        <div className="bg-white dark:bg-slate-900 p-4 sm:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
                            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                                <div>
                                    <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mb-1">System Audit Trail</h2>
                                    <p className="text-slate-500 dark:text-slate-400 text-sm">Security log of all system and schedule modifications.</p>
                                </div>
                                <div className="relative w-full md:w-64">
                                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                                    <input
                                        type="text"
                                        placeholder="Search logs..."
                                        value={auditSearch}
                                        onChange={e => setAuditSearch(e.target.value)}
                                        className="w-full pl-10 pr-4 py-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-blue-500"
                                    />
                                </div>
                            </div>

                            <div className="space-y-3">
                                {auditLogs.length === 0 ? (
                                    <div className="text-center py-16 text-slate-400 bg-slate-50/50 dark:bg-slate-800/40 rounded-2xl border border-dashed border-slate-200 dark:border-slate-700">
                                        No audit log records found.
                                    </div>
                                ) : (
                                    auditLogs
                                        .filter(l => !auditSearch || (l.actorName || '').toLowerCase().includes(auditSearch.toLowerCase()) || (l.details || '').toLowerCase().includes(auditSearch.toLowerCase()))
                                        .slice(0, 50)
                                        .map(log => (
                                            <div key={log.id} className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800/70 rounded-2xl border border-slate-200/80 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between text-xs gap-2 sm:gap-3">
                                                <div className="flex items-start sm:items-center gap-3 min-w-0">
                                                    <div className="p-2 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-bold text-[10px] uppercase shrink-0">
                                                        {log.actorRole}
                                                    </div>
                                                    <div className="min-w-0 break-words">
                                                        <span className="font-bold text-slate-900 dark:text-white">{log.actorName}:</span>{' '}
                                                        <span className="text-slate-600 dark:text-slate-300">{log.details}</span>
                                                    </div>
                                                </div>
                                                <span className="font-mono text-[11px] text-slate-400 shrink-0 self-end sm:self-auto">
                                                    {new Date(log.timestamp).toLocaleTimeString()}
                                                </span>
                                            </div>
                                        ))
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* ADMINS MANAGEMENT & CREDENTIALS VIEW */}
                {activeView === 'ADMINS' && (
                    <div className="space-y-8 animate-in fade-in duration-300">
                        {/* Header Banner */}
                        <div className="bg-slate-900 text-white rounded-2xl p-5 sm:p-6 md:p-8 shadow-sm border border-slate-800">
                            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                                <div className="space-y-2">
                                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-slate-800 text-blue-300 border border-slate-700">
                                        <ShieldCheck size={14} /> Administrator Security & Access
                                    </div>
                                    <h2 className="text-2xl md:text-3xl font-black tracking-tight text-white">
                                        Administrator Profile & Credentials
                                    </h2>
                                    <p className="text-slate-300 text-sm max-w-2xl leading-relaxed">
                                        Manage your administrator account credentials and security access for {currentSchool.name}.
                                    </p>
                                </div>
                                <div className="flex items-center gap-3">
                                    <div className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                                        !currentUser?.mustChangePassword
                                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                            : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                                    }`}>
                                        <span className={`w-2 h-2 rounded-full ${
                                            !currentUser?.mustChangePassword ? 'bg-emerald-400' : 'bg-amber-400'
                                        }`}></span>
                                        {!currentUser?.mustChangePassword
                                            ? 'Custom Password Secured'
                                            : 'Password Change Recommended'}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Status Alert if any */}
                        {adminPassStatus && (
                            <div className={`p-4 rounded-2xl border flex items-start gap-3 text-sm animate-in fade-in duration-200 ${
                                adminPassStatus.type === 'success' 
                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800/70' 
                                    : 'bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-200 border-red-200 dark:border-red-800/70'
                            }`}>
                                {adminPassStatus.type === 'success' ? (
                                    <CheckCircle2 size={20} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                ) : (
                                    <AlertTriangle size={20} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                                )}
                                <div className="font-medium">{adminPassStatus.message}</div>
                            </div>
                        )}

                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                            {/* Left Column: Change Password Card */}
                            <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl p-6 md:p-8 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
                                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
                                            <Key size={20} />
                                        </div>
                                        <div>
                                            <h3 className="font-black text-slate-900 dark:text-white text-lg">Change Administrator Password</h3>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">Update the administrative password for @{currentUser?.username || 'admin'}</p>
                                        </div>
                                    </div>
                                </div>

                                <form onSubmit={handleUpdateAdminPassword} className="space-y-5">
                                    {/* Current Password */}
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center justify-between">
                                            <span>Current Password</span>
                                        </label>
                                        <div className="relative">
                                            <input 
                                                type={showAdminPass.current ? "text" : "password"}
                                                value={adminPassForm.currentPassword}
                                                onChange={e => setAdminPassForm({ ...adminPassForm, currentPassword: e.target.value })}
                                                placeholder="Enter your current password"
                                                className="w-full px-4 py-3.5 pr-11 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-mono"
                                            />
                                            <button 
                                                type="button"
                                                onClick={() => setShowAdminPass(p => ({ ...p, current: !p.current }))}
                                                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                            >
                                                {showAdminPass.current ? <EyeOff size={18} /> : <Eye size={18} />}
                                            </button>
                                        </div>
                                    </div>

                                    {/* New Password */}
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                            New Password
                                        </label>
                                        <div className="relative">
                                            <input 
                                                type={showAdminPass.new ? "text" : "password"}
                                                value={adminPassForm.newPassword}
                                                onChange={e => setAdminPassForm({ ...adminPassForm, newPassword: e.target.value })}
                                                placeholder="Enter new password (min. 4 characters)"
                                                className="w-full px-4 py-3.5 pr-11 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-mono"
                                            />
                                            <button 
                                                type="button"
                                                onClick={() => setShowAdminPass(p => ({ ...p, new: !p.new }))}
                                                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                            >
                                                {showAdminPass.new ? <EyeOff size={18} /> : <Eye size={18} />}
                                            </button>
                                        </div>
                                    </div>

                                    {/* Confirm Password */}
                                    <div className="space-y-1.5">
                                        <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                            Confirm New Password
                                        </label>
                                        <div className="relative">
                                            <input 
                                                type={showAdminPass.confirm ? "text" : "password"}
                                                value={adminPassForm.confirmPassword}
                                                onChange={e => setAdminPassForm({ ...adminPassForm, confirmPassword: e.target.value })}
                                                placeholder="Re-enter new password"
                                                className="w-full px-4 py-3.5 pr-11 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-mono"
                                            />
                                            <button 
                                                type="button"
                                                onClick={() => setShowAdminPass(p => ({ ...p, confirm: !p.confirm }))}
                                                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                            >
                                                {showAdminPass.confirm ? <EyeOff size={18} /> : <Eye size={18} />}
                                            </button>
                                        </div>
                                    </div>

                                    <div className="pt-2 flex flex-col sm:flex-row items-center gap-3">
                                        <button 
                                            type="submit"
                                            disabled={isUpdatingAdminPass}
                                            className="w-full sm:w-auto flex-1 py-3.5 px-6 bg-slate-900 dark:bg-blue-600 text-white rounded-2xl font-bold hover:bg-slate-800 dark:hover:bg-blue-700 active:scale-[0.98] transition-all flex items-center justify-center gap-2 shadow-lg shadow-slate-900/10 disabled:opacity-50 cursor-pointer"
                                        >
                                            {isUpdatingAdminPass ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
                                            <span>Save New Password</span>
                                        </button>
                                    </div>
                                </form>
                            </div>

                            {/* Right Column: Live Admin Profile Card */}
                            <div className="lg:col-span-5 space-y-6">
                                {/* Profile Card */}
                                <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-sm space-y-5">
                                    <div className="flex items-center gap-4">
                                        <div className="w-14 h-14 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-black text-xl uppercase">
                                            {(currentUser?.name || 'AD').slice(0, 2)}
                                        </div>
                                        <div>
                                            <h4 className="font-black text-slate-900 dark:text-white text-base">{currentUser?.name || 'Administrator'}</h4>
                                            <p className="text-xs text-slate-500 dark:text-slate-400">Username: <span className="font-mono font-bold text-slate-800 dark:text-slate-100">@{currentUser?.username || 'admin'}</span></p>
                                            <div className="mt-1 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70">
                                                <ShieldCheck size={12} /> {currentUser?.tier || 'SUPER_ADMIN'}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                                        <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-slate-600 dark:text-slate-400">
                                            <span>Account Tier</span>
                                            <span className="font-bold text-slate-900 dark:text-slate-100">{currentUser?.tier || 'SUPER_ADMIN'}</span>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-slate-600 dark:text-slate-400">
                                            <span>Password Security</span>
                                            <span className={`font-bold ${
                                                !currentUser?.mustChangePassword
                                                    ? 'text-emerald-600 dark:text-emerald-400'
                                                    : 'text-amber-600 dark:text-amber-400'
                                            }`}>
                                                {!currentUser?.mustChangePassword
                                                    ? 'Custom Password Active'
                                                    : 'Password Change Recommended'}
                                            </span>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-slate-600 dark:text-slate-400">
                                            <span>Active Institution</span>
                                            <span className="font-bold text-slate-900 dark:text-slate-100">{currentSchool.name}</span>
                                        </div>
                                        <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-slate-600 dark:text-slate-400">
                                            <span>Cloud Sync</span>
                                            <span className="font-bold text-blue-600 dark:text-blue-400">Firestore & Real-Time SSE</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Production Workspace Card */}
                                <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-6 border border-slate-200 dark:border-slate-700 space-y-3">
                                    <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-200 font-black text-sm">
                                        <Sparkles size={16} className="text-indigo-600 dark:text-indigo-400" /> School Production Workspace
                                    </div>
                                    <p className="text-xs text-indigo-800 dark:text-indigo-200/90 leading-relaxed">
                                        Your institution workspace is ready. Register faculty members, configure subject periods and class streams, and generate conflict-free master timetables.
                                    </p>
                                    <div className="pt-2 flex items-center gap-2 text-[11px] text-indigo-600 dark:text-indigo-300 font-semibold">
                                        <span>Official creator:</span>
                                        <a href="https://pbfa.netlify.app" target="_blank" rel="noopener noreferrer" className="font-bold underline hover:text-indigo-900 dark:hover:text-indigo-100">
                                            PBFA INNOVATIONS AND TECHNOLOGY
                                        </a>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </main>
        </div>

        {/* DELETE MODAL */}
        {deleteModal && (
            <div className="fixed inset-0 z-[100] bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-4 animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg p-5 sm:p-8 max-w-md w-full animate-in zoom-in-95 duration-200 border border-slate-200 dark:border-slate-800">
                    <div className="w-16 h-16 bg-red-50 dark:bg-red-950/50 text-red-500 dark:text-red-400 rounded-2xl flex items-center justify-center mb-6 mx-auto">
                        <Trash2 size={32}/>
                    </div>
                    <h3 className="text-2xl font-black text-center text-slate-800 dark:text-slate-100 mb-2">Delete {deleteModal.name}?</h3>
                    <p className="text-center text-slate-500 dark:text-slate-400 mb-8 leading-relaxed">
                        Are you sure you want to delete this {deleteModal?.type ? deleteModal.type.toLowerCase() : 'item'}? This action is permanent and cannot be undone.
                    </p>
                    <div className="grid grid-cols-2 gap-4">
                        <button 
                            onClick={() => setDeleteModal(null)} 
                            className="py-3 px-4 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold rounded-xl hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                        >
                            No, go back
                        </button>
                        <button 
                            onClick={confirmDelete} 
                            className="py-3 px-4 bg-red-500 text-white font-bold rounded-xl hover:bg-red-600 shadow-lg shadow-red-500/20 transition-all flex items-center justify-center gap-2"
                        >
                            <Trash2 size={18}/> Yes, Delete
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* MODAL: Edit Cell */}
        {showCellEditModal && (() => {
            const modalGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : grid;
            const editSubjectObj = subjects.find(s => s.id === cellEditForm.subjectId);
            const maxTeachersForEditSlot =
                cellEditForm.subjectId && cellEditForm.subjectId !== 'FREE'
                    ? getMaxTeachersPerSubjectSlot(editSubjectObj, cellEditForm.subjectId)
                    : 1;
            const isDualReligiousSlot = maxTeachersForEditSlot >= 2;
            const coSlotCount = Math.max(0, maxTeachersForEditSlot - 1);
            const activeCoTeacherIds: string[] = isDualReligiousSlot
                ? Array.from({ length: coSlotCount }, (_, idx) =>
                      idx === 0 ? (cellEditForm.coTeacherId || '') : (cellEditForm.extraTeacherIds?.[idx - 1] || '')
                  )
                : [];
            const effectiveCoTeacherIds = activeCoTeacherIds.filter(
                (id, idx, arr) => Boolean(id && id !== 'SYSTEM' && id !== cellEditForm.teacherId && arr.indexOf(id) === idx)
            );
            const effectiveTeacherIdsForEval = [
                ...(cellEditForm.teacherId && cellEditForm.teacherId !== 'SYSTEM' ? [cellEditForm.teacherId] : []),
                ...effectiveCoTeacherIds
            ];

            const slotEval = evaluateManualPlacement({
                grid: modalGrid,
                classId: selectedClassId,
                day: showCellEditModal.d,
                period: showCellEditModal.p,
                subjectId: cellEditForm.subjectId,
                teacherId: cellEditForm.teacherId,
                coTeacherId: effectiveCoTeacherIds[0],
                teacherIds: effectiveTeacherIdsForEval.length > 0 ? effectiveTeacherIdsForEval : undefined,
                roomId: cellEditForm.roomId,
                classes,
                teachers,
                subjects,
                rooms,
                periodsPerDay: TIMETABLE_CONFIG.PERIODS_PER_DAY
            });
            const selectedTeacherBusy =
                cellEditForm.subjectId &&
                cellEditForm.subjectId !== 'FREE' &&
                cellEditForm.teacherId &&
                cellEditForm.teacherId !== 'SYSTEM'
                    ? checkTeacherBusyAtSlot(modalGrid, cellEditForm.teacherId, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes)
                    : { busy: false, conflictingClassIds: [] as string[], conflictingClassNames: [] as string[] };
            const selectedCoTeacherBusyMap = effectiveCoTeacherIds.map(id => ({
                id,
                check: checkTeacherBusyAtSlot(modalGrid, id, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes)
            }));
            const anyCoTeacherBusy = selectedCoTeacherBusyMap.some(item => item.check.busy);
            const hasBlockingClash =
                selectedTeacherBusy.busy ||
                anyCoTeacherBusy ||
                slotEval.criticalIssues.some(i => i.code === 'ROOM_CLASH' || i.code === 'INELIGIBLE_SUBJECT' || i.code === 'TEACHER_UNAVAILABLE');

            const isQualifiedTeacher = (t: Teacher) =>
                (editSubjectObj && isTeacherAssignedToSubjectInClass(t, selectedClassId, editSubjectObj)) ||
                t.subjectsTaught.includes(cellEditForm.subjectId);

            return (
            <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center animate-in fade-in p-3 sm:p-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-8 rounded-2xl shadow-lg w-full max-w-md animate-in zoom-in-95 max-h-[90vh] overflow-y-auto custom-scrollbar">
                    <h3 className="font-bold text-xl mb-6 text-slate-800 dark:text-slate-100">Edit Slot</h3>
                    
                    <div className="space-y-4 mb-6">
                        <div className="p-4 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-700">
                             <div className="text-xs font-bold text-slate-400 uppercase mb-1">Time Slot</div>
                             <div className="font-medium text-slate-800 dark:text-slate-100">
                               {DAYS[showCellEditModal.d]} • {bellSchedule.periods[showCellEditModal.p]?.label || `P${showCellEditModal.p + 1}`}{' '}
                               {bellSchedule.periods[showCellEditModal.p]?.time ? `(${bellSchedule.periods[showCellEditModal.p].time})` : ''}
                             </div>
                        </div>

                        <div>
                            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block ml-1">Assign Subject</label>
                            <select 
                                className="w-full p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl outline-none font-bold text-sm"
                                value={cellEditForm.subjectId}
                                onChange={e => {
                                    const nextSubId = e.target.value;
                                    const nextSubObj = subjects.find(s => s.id === nextSubId);
                                    const nextMax = nextSubId && nextSubId !== 'FREE' ? getMaxTeachersPerSubjectSlot(nextSubObj, nextSubId) : 1;
                                    const keepCo = nextMax >= 2;
                                    setCellEditForm({
                                        ...cellEditForm,
                                        subjectId: nextSubId,
                                        coTeacherId: keepCo ? (cellEditForm.coTeacherId || '') : '',
                                        extraTeacherIds: keepCo ? (cellEditForm.extraTeacherIds || []).slice(0, Math.max(0, nextMax - 2)) : [],
                                    });
                                }}
                            >
                                <option value="">(Empty Slot)</option>
                                <option value="FREE">FREE PERIOD</option>
                                {subjects.filter(s => {
                                    // Strictly filter subjects eligible for this specific class
                                    const cls = classes.find(c => c.id === selectedClassId);
                                    return cls ? isSubjectEligibleForClass(s, cls) : true;
                                }).map(s => <option key={s.id} value={s.id}>{s.name} ({s.code || s.id})</option>)}
                            </select>
                        </div>

                        {cellEditForm.subjectId && cellEditForm.subjectId !== 'FREE' && (
                            <>
                                <div>
                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block ml-1">
                                        {isDualReligiousSlot ? `Primary Teacher (${editSubjectObj?.name || 'Co-Taught'})` : 'Assign Teacher'}
                                    </label>
                                    <select 
                                        className={`w-full p-4 bg-slate-50 dark:bg-slate-800 border rounded-xl outline-none font-bold text-sm ${selectedTeacherBusy.busy ? 'border-red-400 dark:border-red-700 bg-red-50/40 dark:bg-red-950/40 text-red-900 dark:text-red-200' : 'border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'}`}
                                        value={cellEditForm.teacherId}
                                        onChange={e => setCellEditForm({...cellEditForm, teacherId: e.target.value})}
                                    >
                                        <option value="SYSTEM">System / TBD</option>
                                        {teachers.filter(isQualifiedTeacher).map(t => {
                                            const busyCheck = checkTeacherBusyAtSlot(modalGrid, t.id, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes);
                                            const label = busyCheck.busy
                                                ? `${t.name} (Clash: Busy in ${busyCheck.conflictingClassNames.join(', ')})`
                                                : t.name;
                                            return (
                                                <option key={t.id} value={t.id} disabled={busyCheck.busy && cellEditForm.teacherId !== t.id}>
                                                    {label}
                                                </option>
                                            );
                                        })}
                                        <optgroup label="Other Teachers">
                                            {teachers.filter(t => !isQualifiedTeacher(t)).map(t => {
                                                const busyCheck = checkTeacherBusyAtSlot(modalGrid, t.id, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes);
                                                const label = busyCheck.busy
                                                    ? `${t.name} (Clash: Busy in ${busyCheck.conflictingClassNames.join(', ')})`
                                                    : t.name;
                                                return (
                                                    <option key={t.id} value={t.id} disabled={busyCheck.busy && cellEditForm.teacherId !== t.id}>
                                                        {label}
                                                    </option>
                                                );
                                            })}
                                        </optgroup>
                                    </select>
                                    {selectedTeacherBusy.busy && (
                                        <div className="mt-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
                                            <AlertTriangle size={14} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                                            <span>
                                                Interclash: This teacher is already teaching {selectedTeacherBusy.conflictingClassNames.join(', ')} on {DAYS[showCellEditModal.d]} P{showCellEditModal.p + 1}. Select another teacher.
                                            </span>
                                        </div>
                                    )}
                                </div>

                                {isDualReligiousSlot && (
                                    <div className="space-y-3">
                                        {activeCoTeacherIds.map((coValue, coIdx) => {
                                            const takenElsewhere = new Set([
                                                cellEditForm.teacherId,
                                                ...activeCoTeacherIds.filter((_, i) => i !== coIdx)
                                            ]);
                                            const busyEntry = coValue ? selectedCoTeacherBusyMap.find(x => x.id === coValue)?.check : undefined;
                                            const isCoBusy = Boolean(busyEntry?.busy);
                                            const setCoSlotValue = (val: string) => {
                                                if (coIdx === 0) {
                                                    setCellEditForm({ ...cellEditForm, coTeacherId: val });
                                                } else {
                                                    const nextExtras = [...(cellEditForm.extraTeacherIds || [])];
                                                    nextExtras[coIdx - 1] = val;
                                                    setCellEditForm({ ...cellEditForm, extraTeacherIds: nextExtras });
                                                }
                                            };
                                            return (
                                                <div key={`co-slot-${coIdx}`}>
                                                    <label className="text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase mb-1 block ml-1">
                                                        {coSlotCount > 1
                                                            ? `Co-Teacher ${coIdx + 2} (${editSubjectObj?.name || 'Shared'} — Optional)`
                                                            : `Co-Teacher (${editSubjectObj?.name || 'Shared'} — Optional)`}
                                                    </label>
                                                    <select
                                                        className={`w-full p-4 bg-slate-50 dark:bg-slate-800 border rounded-xl outline-none font-bold text-sm ${isCoBusy ? 'border-red-400 dark:border-red-700 bg-red-50/40 dark:bg-red-950/40 text-red-900 dark:text-red-200' : 'border-indigo-200 dark:border-indigo-700/70 text-slate-900 dark:text-slate-100'}`}
                                                        value={coValue}
                                                        onChange={e => setCoSlotValue(e.target.value)}
                                                    >
                                                        <option value="">None</option>
                                                        {teachers.filter(t => !takenElsewhere.has(t.id) && isQualifiedTeacher(t)).map(t => {
                                                            const busyCheck = checkTeacherBusyAtSlot(modalGrid, t.id, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes);
                                                            const label = busyCheck.busy
                                                                ? `${t.name} (Clash: Busy in ${busyCheck.conflictingClassNames.join(', ')})`
                                                                : t.name;
                                                            return (
                                                                <option key={t.id} value={t.id} disabled={busyCheck.busy && coValue !== t.id}>
                                                                    {label}
                                                                </option>
                                                            );
                                                        })}
                                                        <optgroup label="Other Teachers">
                                                            {teachers.filter(t => !takenElsewhere.has(t.id) && !isQualifiedTeacher(t)).map(t => {
                                                                const busyCheck = checkTeacherBusyAtSlot(modalGrid, t.id, showCellEditModal.d, showCellEditModal.p, selectedClassId, classes);
                                                                const label = busyCheck.busy
                                                                    ? `${t.name} (Clash: Busy in ${busyCheck.conflictingClassNames.join(', ')})`
                                                                    : t.name;
                                                                return (
                                                                    <option key={t.id} value={t.id} disabled={busyCheck.busy && coValue !== t.id}>
                                                                        {label}
                                                                    </option>
                                                                );
                                                            })}
                                                        </optgroup>
                                                    </select>
                                                    {isCoBusy && busyEntry && (
                                                        <div className="mt-2 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 flex items-start gap-2">
                                                            <AlertTriangle size={14} className="shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                                                            <span>
                                                                Co-teacher Interclash: Already teaching {busyEntry.conflictingClassNames.join(', ')} on {DAYS[showCellEditModal.d]} P{showCellEditModal.p + 1}.
                                                            </span>
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                                            Up to {maxTeachersForEditSlot} teachers can teach this split subject simultaneously in this class slot.
                                        </p>
                                    </div>
                                )}

                                <div>
                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block ml-1">Assign Room / Venue Override</label>
                                    <select 
                                        className="w-full p-4 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl outline-none font-bold text-sm"
                                        value={cellEditForm.roomId || ''}
                                        onChange={e => setCellEditForm({...cellEditForm, roomId: e.target.value})}
                                    >
                                        <option value="">Default Classroom</option>
                                        {rooms.map(r => (
                                            <option key={r.id} value={r.id}>{r.name} ({r.capacity} seats)</option>
                                        ))}
                                    </select>
                                </div>

                                {(slotEval.criticalIssues.length > 0 || slotEval.warningIssues.length > 0) && (
                                    <div className="space-y-1.5">
                                        {slotEval.criticalIssues.filter(i => i.code !== 'TEACHER_INTERCLASH').map((issue, idx) => (
                                            <div key={`crit_${idx}`} className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">
                                                {issue.title}: {issue.message}
                                            </div>
                                        ))}
                                        {slotEval.warningIssues.map((issue, idx) => (
                                            <div key={`warn_${idx}`} className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-semibold text-amber-800 dark:text-amber-200">
                                                {issue.title}: {issue.message}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    <div className="flex justify-end gap-3">
                        <button onClick={() => setShowCellEditModal(null)} className="px-6 py-3 text-slate-500 dark:text-slate-400 font-bold hover:bg-slate-50 dark:hover:bg-slate-800 rounded-xl">Cancel</button>
                        <button
                            onClick={handleSaveCell}
                            disabled={hasBlockingClash}
                            className={`px-6 py-3 rounded-xl font-bold shadow-lg transition-all ${
                                hasBlockingClash
                                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed shadow-none'
                                    : 'bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700'
                            }`}
                        >
                            Save Changes
                        </button>
                    </div>
                </div>
            </div>
            );
        })()}

        {/* MODAL: Add/Edit Entity */}
        {modalType && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-3 sm:p-4">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-8 rounded-2xl shadow-lg w-full max-w-md animate-in zoom-in-95 max-h-[90vh] overflow-y-auto custom-scrollbar">
                    <h3 className="font-bold text-xl mb-6 text-slate-900 dark:text-slate-100">
                        {entityForm.id ? 'Edit' : 'Add'} {modalType === 'SUBJECT' ? 'Subject' : modalType === 'CLASS' ? 'Class' : modalType === 'TEACHER' ? 'Teacher' : 'Administrator'}
                    </h3>
                    <div className="space-y-4">
                        <input className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder="Name" value={entityForm.name||''} onChange={e=>setEntityForm({...entityForm, name: e.target.value})} />
                        
                        {/* TEACHER SPECIFIC FIELDS */}
                        {modalType === 'TEACHER' && (
                             <>
                                <input className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder="Username (e.g. teacher1)" value={entityForm.username||''} onChange={e=>setEntityForm({...entityForm, username: e.target.value})} />
                                <input type="password" className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder={entityForm.id ? 'New Password (optional)' : 'Set Password'} value={entityForm.password||''} onChange={e=>setEntityForm({...entityForm, password: e.target.value})} />
                                <div className="flex flex-col gap-1">
                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 ml-1">Max Weekly Periods (1–{TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS})</label>
                                    <input type="number" min={1} max={TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS} className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder={`Leave blank for school default (${settings.maxWeeklyPeriodsPerTeacher || 30})`} value={entityForm.maxPeriodsPerWeek ?? ''} onChange={e=>setEntityForm({...entityForm, maxPeriodsPerWeek: e.target.value})} />
                                </div>
                             </>
                        )}

                        {/* ADMIN SPECIFIC FIELDS */}
                        {modalType === 'ADMIN' && (
                             <>
                                <input className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder="Username (e.g. principal)" value={entityForm.username||''} onChange={e=>setEntityForm({...entityForm, username: e.target.value})} />
                                <input type="password" className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder={entityForm.id ? 'New Password (optional, min. 8 chars)' : 'Set Password (min. 8 characters)'} value={entityForm.password||''} onChange={e=>setEntityForm({...entityForm, password: e.target.value})} />
                                <select className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl border outline-none font-bold text-sm" value={entityForm.tier || 'SUPPORT_ADMIN'} onChange={e=>setEntityForm({...entityForm, tier: e.target.value})}>
                                    <option value="SUPPORT_ADMIN">Support Admin</option>
                                    <option value="ACADEMIC_ADMIN">Academic Admin</option>
                                    <option value="SUPER_ADMIN">Super Admin</option>
                                </select>
                                <input className="w-full p-4 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 rounded-xl border outline-none" placeholder="Department (optional)" value={entityForm.department||''} onChange={e=>setEntityForm({...entityForm, department: e.target.value})} />
                             </>
                        )}
                        
                        {/* CLASS SPECIFIC FIELDS */}
                        {modalType === 'CLASS' && (
                             <div className="space-y-4">
                                 <div>
                                     <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1.5 block">Academic Tier Level</label>
                                     <div className="grid grid-cols-2 gap-2">
                                         <button
                                             type="button"
                                             onClick={() => setEntityForm({ ...entityForm, level: 'JUNIOR' })}
                                             className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                                 (entityForm.level || 'JUNIOR') === 'JUNIOR'
                                                     ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                                     : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                             }`}
                                         >
                                             🎓 Junior Class
                                         </button>
                                         <button
                                             type="button"
                                             onClick={() => setEntityForm({ ...entityForm, level: 'SENIOR' })}
                                             className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                                 entityForm.level === 'SENIOR'
                                                     ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                                     : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                             }`}
                                         >
                                             🏛️ Senior Class
                                         </button>
                                     </div>
                                     <p className="text-[11px] text-slate-400 mt-1.5">
                                         {(entityForm.level || 'JUNIOR') === 'JUNIOR' 
                                             ? 'Will automatically inherit all Junior school subjects and weekly periods.'
                                             : 'Will automatically inherit Senior curriculum subjects for its configured stream.'
                                         }
                                     </p>
                                 </div>

                                 {/* Senior Stream Selector for Class */}
                                 {(entityForm.level === 'SENIOR') && (
                                     <div>
                                         <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block">Curriculum Stream</label>
                                         <select
                                             className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-sm font-bold text-slate-800 dark:text-slate-100 outline-none"
                                             value={entityForm.stream || (entityForm.name && entityForm.name.toUpperCase().includes('BC') ? 'BC' : 'SCIENCE')}
                                             onChange={e => setEntityForm({ ...entityForm, stream: e.target.value })}
                                         >
                                             <option value="SCIENCE">🔬 A / Science Stream (SS1A1–SS3A2)</option>
                                             <option value="BC">📊 Combined BC Stream (SS1BC–SS3BC)</option>
                                             <option value="GENERAL">🌐 General Senior Stream</option>
                                         </select>
                                     </div>
                                 )}

                                 <div>
                                     <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block">Form / Class Teacher</label>
                                     <select 
                                         className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-sm font-bold text-slate-800 dark:text-slate-100 outline-none"
                                         value={entityForm.assignedTeacherId || ''}
                                         onChange={e => setEntityForm({ ...entityForm, assignedTeacherId: e.target.value })}
                                     >
                                         <option value="">(Select Form Teacher)</option>
                                         {teachers.map(t => (
                                             <option key={t.id} value={t.id}>{t.name} (@{t.username})</option>
                                         ))}
                                     </select>
                                 </div>
                             </div>
                        )}

                        {/* SUBJECT SPECIFIC FIELDS (With Class Targeting & Accurate Live Remaining Spaces Calculator) */}
                        {modalType === 'SUBJECT' && (() => {
                            const selectedLevel: AcademicLevel = entityForm.level || 'JUNIOR';
                            const totalCapacity = TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS; // 38 instructional teaching slots
                            const selectedStream = selectedLevel === 'JUNIOR'
                                ? 'ALL'
                                : ((entityForm.stream as 'SCIENCE' | 'BC' | 'ALL') || 'ALL');
                            const isSpecificScope = entityForm.targetScopeMode === 'SPECIFIC';

                            const candidateClasses = classes.filter(c => {
                                const cLevel: AcademicLevel = c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
                                if (cLevel !== selectedLevel) return false;
                                if (selectedLevel === 'SENIOR' && selectedStream !== 'ALL') {
                                    return getClassStream(c) === selectedStream;
                                }
                                return true;
                            });
                            const selectedClassIds: string[] = Array.isArray(entityForm.eligibleClassIds)
                                ? entityForm.eligibleClassIds
                                : [];

                            const currentPeriods = Math.max(0, parseInt(entityForm.defaultPeriodCount, 10) || 0);
                            const draftSubject: Subject = {
                                id: entityForm.id || '__draft_subject__',
                                name: entityForm.name || 'New Subject',
                                code: entityForm.code || 'SUBJ',
                                category: selectedLevel,
                                level: selectedLevel,
                                stream: selectedStream,
                                eligibleClassIds: isSpecificScope ? selectedClassIds : undefined,
                                isCore: entityForm.isCore === 'true' || entityForm.isCore === true,
                                defaultPeriodCount: currentPeriods,
                                periodsPerWeek: currentPeriods,
                                maxPerDay: parseInt(entityForm.maxPerDay, 10) || 1
                            };

                            const targetClassesForBudget = getSubjectTargetClasses(draftSubject, classes);
                            const fallbackTargetClasses = targetClassesForBudget.length > 0 ? targetClassesForBudget : candidateClasses;

                            const baseWithoutCurrent = subjects.filter(s => s.id !== entityForm.id);
                            const existingCohortSummary = computeClassesWeeklyLoadSummary(fallbackTargetClasses, baseWithoutCurrent, totalCapacity);
                            const withDraftSummary = computeClassesWeeklyLoadSummary(
                                fallbackTargetClasses,
                                [...baseWithoutCurrent, ...(currentPeriods > 0 ? [draftSubject] : [])],
                                totalCapacity
                            );

                            const otherSubjectsMax = fallbackTargetClasses.length > 0
                                ? existingCohortSummary.maxAssigned
                                : baseWithoutCurrent
                                    .filter(s => {
                                        const sl: AcademicLevel = s.level || (s.category === 'JSS' || s.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
                                        if (sl !== selectedLevel) return false;
                                        if (selectedLevel === 'SENIOR' && selectedStream !== 'ALL') {
                                            const ss = s.stream || getSubjectStream(s);
                                            return ss === selectedStream || ss === 'ALL';
                                        }
                                        return true;
                                    })
                                    .reduce((sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 0), 0);

                            const remainingSpaces = fallbackTargetClasses.length > 0
                                ? withDraftSummary.minRemaining
                                : totalCapacity - (otherSubjectsMax + currentPeriods);
                            const isOver = remainingSpaces < 0;

                            const toggleTargetClass = (cid: string) => {
                                const exists = selectedClassIds.includes(cid);
                                const next = exists
                                    ? selectedClassIds.filter(id => id !== cid)
                                    : [...selectedClassIds, cid];
                                setEntityForm({ ...entityForm, targetScopeMode: 'SPECIFIC', eligibleClassIds: next });
                            };

                            const applyClassPreset = (matcher: (c: Class) => boolean) => {
                                const matchedIds = candidateClasses.filter(matcher).map(c => c.id);
                                setEntityForm({
                                    ...entityForm,
                                    targetScopeMode: 'SPECIFIC',
                                    eligibleClassIds: matchedIds
                                });
                            };

                            return (
                                <div className="space-y-4">
                                    {/* Level Selection */}
                                    <div>
                                        <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1.5 block">Curriculum Academic Level</label>
                                        <div className="grid grid-cols-2 gap-2">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (selectedLevel === 'JUNIOR') return;
                                                    setEntityForm({
                                                        ...entityForm,
                                                        level: 'JUNIOR',
                                                        stream: 'ALL',
                                                        eligibleClassIds: undefined,
                                                        targetScopeMode: 'ALL'
                                                    });
                                                }}
                                                className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                                    selectedLevel === 'JUNIOR'
                                                        ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                                }`}
                                            >
                                                🎓 Junior Subject
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (selectedLevel === 'SENIOR') return;
                                                    setEntityForm({
                                                        ...entityForm,
                                                        level: 'SENIOR',
                                                        stream: entityForm.stream || 'ALL',
                                                        eligibleClassIds: undefined,
                                                        targetScopeMode: 'ALL'
                                                    });
                                                }}
                                                className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                                    selectedLevel === 'SENIOR'
                                                        ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                                        : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                                }`}
                                            >
                                                🏛️ Senior Subject
                                            </button>
                                        </div>
                                    </div>

                                    {/* Senior Stream Selector */}
                                    {selectedLevel === 'SENIOR' && (
                                        <div>
                                            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1.5 block">Senior Stream Eligibility</label>
                                            <select
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-sm font-bold text-slate-800 dark:text-slate-100 outline-none"
                                                value={selectedStream}
                                                onChange={e => {
                                                    const nextStream = e.target.value as 'SCIENCE' | 'BC' | 'ALL';
                                                    const filteredIds = isSpecificScope
                                                        ? selectedClassIds.filter(cid => {
                                                            const cls = classes.find(c => c.id === cid);
                                                            return cls && (nextStream === 'ALL' || getClassStream(cls) === nextStream);
                                                        })
                                                        : undefined;
                                                    setEntityForm({ ...entityForm, stream: nextStream, eligibleClassIds: filteredIds });
                                                }}
                                            >
                                                <option value="ALL">🌐 Common (Both Science &amp; BC Streams)</option>
                                                <option value="SCIENCE">🔬 A / Science Streams Only (SS1A1–SS3A2)</option>
                                                <option value="BC">📊 Combined BC Streams Only (SS1BC–SS3BC)</option>
                                            </select>
                                        </div>
                                    )}

                                    {/* Target Classes Scope Selector (Supports JSS 2 & 3 BST, SS3 JAMB, etc.) */}
                                    <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <label className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase">Target Classes</label>
                                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                                                {isSpecificScope
                                                    ? `${selectedClassIds.length} selected`
                                                    : `All ${candidateClasses.length} matching`}
                                            </span>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setEntityForm({ ...entityForm, targetScopeMode: 'ALL', eligibleClassIds: undefined })}
                                                className={`py-2 px-2.5 rounded-xl border text-xs font-bold transition-all ${
                                                    !isSpecificScope
                                                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                                }`}
                                            >
                                                All Matching Classes
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setEntityForm({
                                                    ...entityForm,
                                                    targetScopeMode: 'SPECIFIC',
                                                    eligibleClassIds: selectedClassIds
                                                })}
                                                className={`py-2 px-2.5 rounded-xl border text-xs font-bold transition-all ${
                                                    isSpecificScope
                                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                                }`}
                                            >
                                                Specific Classes Only
                                            </button>
                                        </div>

                                        {isSpecificScope && (
                                            <div className="space-y-2.5 pt-1">
                                                {/* Quick Grade / Exam Cohort Presets */}
                                                <div className="flex flex-wrap gap-1.5">
                                                    {selectedLevel === 'JUNIOR' ? (
                                                        <>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(JS|JSS)\s*1/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400">
                                                                JSS 1
                                                            </button>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(JS|JSS)\s*[23]/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:border-indigo-400">
                                                                JSS 2 &amp; JSS 3
                                                            </button>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(JS|JSS)\s*3/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400">
                                                                JSS 3 Only
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(SS|SSS)\s*1/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400">
                                                                SS 1
                                                            </button>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(SS|SSS)\s*2/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:border-indigo-400">
                                                                SS 2
                                                            </button>
                                                            <button type="button" onClick={() => applyClassPreset(c => /^(SS|SSS)\s*3/i.test(c.name || c.id))} className="px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800 text-[11px] font-bold text-purple-700 dark:text-purple-300 hover:border-purple-400">
                                                                {selectedStream === 'SCIENCE' ? 'SS3 Science' : selectedStream === 'BC' ? 'SS3 BC' : 'All SS3 (JAMB)'}
                                                            </button>
                                                            {selectedStream !== 'ALL' && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const allSs3 = classes
                                                                            .filter(c => {
                                                                                const cLevel: AcademicLevel = c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
                                                                                return cLevel === 'SENIOR' && /^(SS|SSS)\s*3/i.test(c.name || c.id);
                                                                            })
                                                                            .map(c => c.id);
                                                                        setEntityForm({
                                                                            ...entityForm,
                                                                            stream: 'ALL',
                                                                            targetScopeMode: 'SPECIFIC',
                                                                            eligibleClassIds: allSs3
                                                                        });
                                                                    }}
                                                                    className="px-2 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:border-indigo-400"
                                                                >
                                                                    All SS3 (Sci + BC)
                                                                </button>
                                                            )}
                                                        </>
                                                    )}
                                                    <button type="button" onClick={() => setEntityForm({ ...entityForm, targetScopeMode: 'SPECIFIC', eligibleClassIds: [] })} className="px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-400 hover:text-rose-500">
                                                        Clear
                                                    </button>
                                                </div>

                                                {/* Individual Class Check Pills */}
                                                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto custom-scrollbar">
                                                    {candidateClasses.map(cls => {
                                                        const active = selectedClassIds.includes(cls.id);
                                                        return (
                                                            <button
                                                                key={cls.id}
                                                                type="button"
                                                                onClick={() => toggleTargetClass(cls.id)}
                                                                className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-all ${
                                                                    active
                                                                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                                                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400'
                                                                }`}
                                                            >
                                                                {cls.name}
                                                            </button>
                                                        );
                                                    })}
                                                    {candidateClasses.length === 0 && (
                                                        <span className="text-[11px] text-slate-400">No matching classes found for this level/stream.</span>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>

                                    {/* Subject Code & Core/Elective */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block">Subject Code</label>
                                            <input 
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl border text-sm font-bold uppercase outline-none" 
                                                placeholder="e.g. MTH" 
                                                value={entityForm.code || ''} 
                                                onChange={e => setEntityForm({ ...entityForm, code: e.target.value.toUpperCase() })} 
                                            />
                                        </div>
                                        <div>
                                            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block">Subject Type</label>
                                            <select 
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl border text-sm font-bold outline-none" 
                                                value={entityForm.isCore === false || entityForm.isCore === 'false' ? 'false' : 'true'} 
                                                onChange={e => setEntityForm({ ...entityForm, isCore: e.target.value })}
                                            >
                                                <option value="true">Core Subject</option>
                                                <option value="false">Elective Subject</option>
                                            </select>
                                        </div>
                                    </div>

                                    {/* Times per Week & Times in a Day */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 block">
                                                Times / Week
                                            </label>
                                            <input 
                                                type="number" 
                                                min={1} 
                                                max={10} 
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-base font-black text-slate-900 dark:text-slate-100 focus:bg-white dark:focus:bg-slate-800 outline-none" 
                                                placeholder="e.g. 4" 
                                                value={entityForm.defaultPeriodCount || ''} 
                                                onChange={e => setEntityForm({ ...entityForm, defaultPeriodCount: e.target.value })} 
                                            />
                                            <span className="text-[10px] text-slate-400">Weekly periods</span>
                                        </div>

                                        <div>
                                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase mb-1 block">
                                                Times in a Day
                                            </label>
                                            <select 
                                                className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-sm font-bold text-slate-900 dark:text-slate-100 outline-none" 
                                                value={entityForm.maxPerDay || 1} 
                                                onChange={e => setEntityForm({ ...entityForm, maxPerDay: parseInt(e.target.value) || 1 })}
                                            >
                                                <option value={1}>1x / day (Single)</option>
                                                <option value={2}>2x / day (Double)</option>
                                                <option value={3}>3x / day</option>
                                            </select>
                                            <span className="text-[10px] text-slate-400">Daily limit</span>
                                        </div>
                                    </div>

                                    {/* LIVE REMAINING SPACES LEFT INDICATOR */}
                                    <div className={`p-4 rounded-2xl border transition-all ${
                                        isOver 
                                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800' 
                                            : remainingSpaces <= 2 
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800' 
                                                : 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800'
                                    }`}>
                                        <div className="flex items-center justify-between mb-2">
                                            <div className="flex items-center gap-1.5">
                                                <Clock size={16} className={isOver ? 'text-rose-600 dark:text-rose-400' : 'text-blue-600 dark:text-blue-400'} />
                                                <span className="text-xs font-black text-slate-800 dark:text-slate-100">Remaining Timetable Spaces</span>
                                            </div>
                                            <span className={`text-xs font-black px-2.5 py-0.5 rounded-full ${
                                                isOver 
                                                    ? 'bg-rose-600 text-white' 
                                                    : 'bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                                            }`}>
                                                {remainingSpaces} slots left
                                            </span>
                                        </div>

                                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                            Each target class has <strong className="text-slate-900 dark:text-slate-100">{totalCapacity} total spaces</strong>.
                                            {otherSubjectsMax > 0 ? ` Other eligible subjects occupy up to ${otherSubjectsMax} spaces.` : ''}
                                            {currentPeriods > 0 ? ` Assigning this subject ${currentPeriods} times a week (${entityForm.maxPerDay || 1}x/day) leaves ` : ' '}
                                            <strong className={isOver ? 'text-rose-600 dark:text-rose-400 font-black' : 'text-emerald-700 dark:text-emerald-400 font-black'}>
                                                {remainingSpaces} slots left
                                            </strong> in {isSpecificScope && targetClassesForBudget.length > 0 ? `${targetClassesForBudget.length} targeted class(es)` : 'matching classes'}.
                                        </p>

                                        {isOver && (
                                            <div className="mt-2.5 pt-2 border-t border-rose-200 dark:border-rose-800 text-[11px] text-rose-700 dark:text-rose-300 font-bold flex items-center gap-1">
                                                <AlertTriangle size={13} className="shrink-0" />
                                                <span>Overallocated by {Math.abs(remainingSpaces)} spaces! Reduce periods or narrow target classes.</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Preferred Faculty Teacher */}
                                    <div>
                                        <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-1 block">Preferred Faculty Teacher (Optional)</label>
                                        <select 
                                            className="w-full p-3.5 bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 rounded-xl border text-sm font-bold text-slate-800 dark:text-slate-100 outline-none"
                                            value={entityForm.preferredTeacherId || ''}
                                            onChange={e => setEntityForm({ ...entityForm, preferredTeacherId: e.target.value })}
                                        >
                                            <option value="">System Automatic Assignment</option>
                                            {teachers.map(t => (
                                                <option key={t.id} value={t.id}>{t.name} (@{t.username})</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                    <div className="flex justify-end gap-3 mt-6">
                        <button onClick={() => setModalType(null)} className="px-6 py-3 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-bold">Cancel</button>
                        <button onClick={handleEntitySave} className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold transition-colors">Save</button>
                    </div>
                </div>
            </div>
        )}

        {/* MODAL: Teacher Details */}
        {viewTeacher && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg w-full max-w-4xl animate-in zoom-in-95 duration-200 border border-slate-200 dark:border-slate-800 max-h-[92vh] flex flex-col overflow-hidden">
                    <div className="p-4 sm:p-8 border-b border-slate-100 dark:border-slate-800 flex justify-between items-start gap-3 bg-slate-50 dark:bg-slate-900">
                        <div className="flex flex-col sm:flex-row gap-4 sm:gap-6 min-w-0">
                            <div className="w-16 h-16 sm:w-24 sm:h-24 rounded-full border-4 border-white dark:border-slate-800 shadow-sm overflow-hidden bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0">
                                {(viewTeacher.profilePicture || storage.getTeacherProfilePicture(viewTeacher.id)) ? (
                                    <img src={viewTeacher.profilePicture || storage.getTeacherProfilePicture(viewTeacher.id)} className="w-full h-full object-cover" />
                                ) : (
                                    <span className="text-2xl sm:text-3xl font-bold text-slate-400">{viewTeacher.name.charAt(0)}</span>
                                )}
                            </div>
                            <div className="min-w-0">
                                <h2 className="text-xl sm:text-3xl font-black text-slate-900 dark:text-slate-100 mb-1 break-words">{viewTeacher.name}</h2>
                                <div className="flex items-center gap-2 sm:gap-3 text-slate-500 dark:text-slate-400 font-medium mb-3 sm:mb-4 flex-wrap">
                                    <span className="bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider">Teacher</span>
                                    {viewTeacher.lastActive && Date.now() - viewTeacher.lastActive < 120000 ? (
                                        <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider flex items-center gap-1">
                                            <div className="w-2 h-2 bg-emerald-500 rounded-full"></div>
                                            Online
                                        </span>
                                    ) : (
                                        <span className="bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider">
                                            Offline
                                        </span>
                                    )}
                                    <span className="text-xs sm:text-sm">@{viewTeacher.username}</span>
                                </div>
                                <div className="flex gap-3 sm:gap-6 text-xs sm:text-sm flex-wrap">
                                    {viewTeacher.contactEmail && (
                                        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300 break-all">
                                            <Mail size={15} className="text-slate-400 shrink-0"/> {viewTeacher.contactEmail}
                                        </div>
                                    )}
                                    {viewTeacher.contactPhone && (
                                        <div className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                                            <Phone size={15} className="text-slate-400 shrink-0"/> {viewTeacher.contactPhone}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                        <button onClick={() => setViewTeacher(null)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors relative z-10 shrink-0">
                            <X size={22} className="text-slate-400"/>
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 sm:p-8 custom-scrollbar bg-slate-50/30 dark:bg-slate-950/40">
                        {(() => {
                            const modalGrid = (activeScheduleTab === 'DRAFT' && draftGrid) ? draftGrid : (grid || draftGrid);
                            const modalGridWithJamb = (jambConfig.enabled && jambAssignments.length > 0)
                                ? projectJambOntoClassGrid({
                                      baseGrid: modalGrid,
                                      config: jambConfig,
                                      jambSubjects,
                                      assignments: jambAssignments.filter(a => a.teacherIds.includes(viewTeacher.id)),
                                      classes,
                                      settings,
                                  })
                                : modalGrid;
                            const isShowingDraft = !!(modalGrid && draftGrid && modalGrid === draftGrid && (!grid || activeScheduleTab === 'DRAFT'));
                            const teacherScheduleSummary = modalGridWithJamb
                                ? buildPersonalTeacherTimetable({
                                      teacherId: viewTeacher.id,
                                      teacher: viewTeacher,
                                      grid: modalGridWithJamb,
                                      configuredSubjects: subjects,
                                      configuredClasses: classes,
                                      allTeachers: teachers,
                                      settings,
                                  })
                                : null;

                            return (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                            {/* Left Column: Stats & Bio */}
                            <div className="space-y-6">
                                <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                                    <h3 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-4">Workload Summary</h3>
                                    <div className="space-y-4">
                                        <div className="flex justify-between items-center">
                                            <span className="text-slate-600 dark:text-slate-300 font-medium">Assigned Classes</span>
                                            <span className="font-bold text-slate-900 dark:text-slate-100">{viewTeacher.assignedClasses.length}</span>
                                        </div>
                                        <div className="flex justify-between items-center">
                                            <span className="text-slate-600 dark:text-slate-300 font-medium">Subjects Taught</span>
                                            <span className="font-bold text-slate-900 dark:text-slate-100">{viewTeacher.subjectsTaught.length}</span>
                                        </div>
                                        <div className="pt-4 border-t border-slate-50 dark:border-slate-800">
                                            <div className="flex justify-between items-center mb-1">
                                                <span className="text-slate-600 dark:text-slate-300 font-medium">Weekly Periods</span>
                                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                                    {(() => {
                                                        let count = 0;
                                                        if (modalGrid) {
                                                            Object.values(modalGrid).forEach(days => {
                                                                Object.values(days).forEach(periods => {
                                                                    Object.values(periods).forEach((cell: any) => {
                                                                        if (cell && (cell.teacherId === viewTeacher.id || cell.teacherIds?.includes(viewTeacher.id))) {
                                                                            count++;
                                                                        }
                                                                    });
                                                                });
                                                            });
                                                        }
                                                        return count;
                                                    })()}
                                                </span>
                                            </div>
                                            <div className="text-xs text-slate-400">
                                                {teacherScheduleSummary?.unlinkedClashCount
                                                    ? `Bound periods (+${teacherScheduleSummary.unlinkedClashCount} clashing shown in red) · `
                                                    : teacherScheduleSummary?.unlinkedPeriodsCount
                                                        ? `Bound periods (+${teacherScheduleSummary.unlinkedPeriodsCount} pending auto-bind) · `
                                                        : ''}
                                                Cap: {viewTeacher.maxPeriodsPerWeek || settings.maxWeeklyPeriodsPerTeacher || 30} periods/week (max)
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {viewTeacher.bio && (
                                    <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm">
                                        <h3 className="text-sm font-bold text-slate-400 uppercase tracking-wider mb-2">Bio</h3>
                                        <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">{viewTeacher.bio}</p>
                                    </div>
                                )}
                            </div>

                            {/* Right Column: Schedule & Assignments */}
                            <div className="lg:col-span-2 space-y-6">
                                {/* Teaching Assignments Table */}
                                <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm overflow-hidden">
                                    <div className="px-6 py-4 border-b border-slate-50 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/60">
                                        <h3 className="font-bold text-slate-800 dark:text-slate-100">Teaching Assignments</h3>
                                    </div>
                                    <div className="overflow-x-auto">
                                        <table className="w-full text-sm text-left">
                                            <thead className="text-xs text-slate-400 uppercase bg-slate-50/50 dark:bg-slate-800/40">
                                                <tr>
                                                    <th className="px-6 py-3 font-bold">Class</th>
                                                    <th className="px-6 py-3 font-bold">Subject</th>
                                                    <th className="px-6 py-3 font-bold text-right">Periods/Week</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                                                {(() => {
                                                    const loadMap: Record<string, number> = {};
                                                    if (modalGrid) {
                                                        Object.entries(modalGrid).forEach(([cId, days]) => {
                                                            Object.values(days).forEach(periods => {
                                                                Object.values(periods).forEach((cell: any) => {
                                                                    if (cell && (cell.teacherId === viewTeacher.id || cell.teacherIds?.includes(viewTeacher.id))) {
                                                                        const key = `${cId}|${cell.subjectId}`;
                                                                        loadMap[key] = (loadMap[key] || 0) + 1;
                                                                    }
                                                                });
                                                            });
                                                        });
                                                    }
                                                    
                                                    const assignments = Object.entries(loadMap).map(([key, count]) => {
                                                        const [cId, sId] = key.split('|');
                                                        return {
                                                            classId: cId,
                                                            subjectId: sId,
                                                            count
                                                        };
                                                    }).sort((a, b) => a.classId.localeCompare(b.classId));

                                                    if (assignments.length === 0) {
                                                        return (
                                                            <tr>
                                                                <td colSpan={3} className="px-6 py-8 text-center text-slate-400 italic">
                                                                    No active assignments found in current timetable.
                                                                </td>
                                                            </tr>
                                                        );
                                                    }

                                                    return assignments.map((assign, idx) => (
                                                        <tr key={idx} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors">
                                                            <td className="px-6 py-4 font-bold text-slate-700 dark:text-slate-200">
                                                                {classes.find(c => c.id === assign.classId)?.name || assign.classId}
                                                            </td>
                                                            <td className="px-6 py-4 text-slate-600 dark:text-slate-300">
                                                                {subjects.find(s => s.id === assign.subjectId)?.name || assign.subjectId}
                                                            </td>
                                                            <td className="px-6 py-4 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                                                                {assign.count}
                                                            </td>
                                                        </tr>
                                                    ));
                                                })()}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>

                                {/* Personal Schedule Grid */}
                                <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-sm space-y-4">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div className="flex items-center gap-2">
                                            <h3 className="font-bold text-slate-800 dark:text-slate-100">Personal Schedule</h3>
                                            {modalGrid && (
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isShowingDraft ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300' : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300'}`}>
                                                    {isShowingDraft ? 'Draft Preview' : 'Published'}
                                                </span>
                                            )}
                                        </div>
                                        {modalGrid && teacherScheduleSummary?.hasClasses && (
                                            <div className="relative" ref={teacherModalDownloadRef}>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowTeacherModalDownloadMenu(prev => !prev)}
                                                    disabled={isExportingTeacherPng}
                                                    className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl transition shadow-sm cursor-pointer disabled:opacity-60"
                                                >
                                                    <Download size={14} />
                                                    <span>{isExportingTeacherPng ? 'Saving...' : 'Download Schedule'}</span>
                                                    <ChevronDown size={14} className={showTeacherModalDownloadMenu ? 'rotate-180 transition-transform' : 'transition-transform'} />
                                                </button>
                                                {showTeacherModalDownloadMenu && (
                                                    <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 py-2 z-50">
                                                        <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                            Teacher Schedule Export
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowTeacherModalDownloadMenu(false);
                                                                generatePDF(modalGrid, viewTeacher.id, 'TEACHER', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                            }}
                                                            className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                        >
                                                            <FileText size={15} className="text-rose-500 shrink-0" />
                                                            <span>Download PDF</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowTeacherModalDownloadMenu(false);
                                                                generateEntityCSV(modalGrid, viewTeacher.id, 'TEACHER', settings.schoolName, settings.currentTerm, classes, subjects, teachers, rooms, settings);
                                                            }}
                                                            className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                        >
                                                            <ClipboardList size={15} className="text-blue-500 shrink-0" />
                                                            <span>Download CSV</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowTeacherModalDownloadMenu(false);
                                                                generateExcelWorkbook(modalGrid, 'TEACHERS', settings.schoolName, settings.currentTerm, classes, subjects, [viewTeacher], rooms, settings);
                                                            }}
                                                            className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                        >
                                                            <Download size={15} className="text-emerald-500 shrink-0" />
                                                            <span>Download Excel (.xlsx)</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowTeacherModalDownloadMenu(false);
                                                                handleDownloadTeacherModalPNG(viewTeacher.name);
                                                            }}
                                                            className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                                        >
                                                            <Image size={15} className="text-indigo-500 shrink-0" />
                                                            <span>Save PNG Image</span>
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                    {!modalGrid ? (
                                        <div className="text-center py-10 text-slate-400">Timetable not generated.</div>
                                    ) : !teacherScheduleSummary?.hasClasses ? (
                                        <div className="text-center py-10 text-slate-400">No classes scheduled for this teacher.</div>
                                    ) : (
                                        <div className="space-y-4">
                                            {teacherScheduleSummary.clashes.length > 0 && (
                                                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-100 space-y-1.5">
                                                    <div className="flex items-center gap-2 text-xs font-extrabold">
                                                        <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0" />
                                                        <span>{teacherScheduleSummary.clashes.length} Personal Timetable {teacherScheduleSummary.clashes.length === 1 ? 'Clash' : 'Clashes'} Highlighted Below</span>
                                                    </div>
                                                    <ul className="space-y-1 text-xs pl-5 list-disc">
                                                        {teacherScheduleSummary.clashes.map(c => (
                                                            <li key={`${c.dayIndex}-${c.periodIndex}`}>
                                                                <strong>{c.dayName} {c.periodLabel}:</strong> {c.messages.join(' ')}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                </div>
                                            )}
                                            <div ref={teacherModalGridRef} className="bg-white dark:bg-slate-900 rounded-xl p-1">
                                                <TimetableGrid 
                                                    timetable={{ 'MY_SCHEDULE': teacherScheduleSummary.personalDayGrid }} 
                                                    classId="MY_SCHEDULE" 
                                                    isEditable={false} 
                                                    teachers={teachers}
                                                    rooms={rooms}
                                                    subjects={subjects}
                                                    settings={settings}
                                                    themeVariant={isDark ? 'dark_cyan' : 'light'}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                            );
                        })()}
                    </div>
                    
                    <div className="p-4 sm:p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-wrap justify-end gap-3">
                        <button
                            type="button"
                            onClick={() => {
                                setTeacherPassTarget(viewTeacher);
                                setTeacherPassForm({ newPassword: '', confirmPassword: '' });
                                setTeacherPassStatus(null);
                                setShowTeacherPassPlain(false);
                            }}
                            className="px-4 sm:px-5 py-2.5 sm:py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-bold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shadow-sm flex items-center gap-2 text-xs sm:text-sm cursor-pointer"
                        >
                            <Key size={16}/> Reset Password
                        </button>
                        <button onClick={() => {
                            openEditModal('TEACHER', viewTeacher);
                            setViewTeacher(null);
                        }} className="px-4 sm:px-6 py-2.5 sm:py-3 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-bold hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors shadow-sm flex items-center gap-2 text-xs sm:text-sm cursor-pointer">
                            <Settings size={16}/> Edit Profile
                        </button>
                        <button onClick={() => setViewTeacher(null)} className="px-5 sm:px-6 py-2.5 sm:py-3 bg-slate-900 dark:bg-blue-600 text-white rounded-xl font-bold shadow-lg hover:bg-slate-800 dark:hover:bg-blue-700 transition-colors text-xs sm:text-sm cursor-pointer">
                            Close
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* MODAL: Reset Teacher Password (Admin) */}
        {teacherPassTarget && (
            <div className="fixed inset-0 z-[110] bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-4 animate-in fade-in duration-150">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl w-full max-w-md p-6 space-y-5">
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                                Change Teacher Password
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                {teacherPassTarget.name} · @{teacherPassTarget.username || 'teacher'}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setTeacherPassTarget(null)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                        >
                            <X size={18} />
                        </button>
                    </div>

                    {teacherPassStatus && (
                        <div className={`p-3 rounded-xl text-xs font-medium border ${
                            teacherPassStatus.type === 'success'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                                : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
                        }`}>
                            {teacherPassStatus.message}
                        </div>
                    )}

                    <form onSubmit={handleResetTeacherPassword} className="space-y-4">
                        <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                                New Password
                            </label>
                            <div className="relative">
                                <input
                                    type={showTeacherPassPlain ? 'text' : 'password'}
                                    required
                                    minLength={4}
                                    value={teacherPassForm.newPassword}
                                    onChange={(e) => setTeacherPassForm((p) => ({ ...p, newPassword: e.target.value }))}
                                    placeholder="At least 4 characters"
                                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowTeacherPassPlain((v) => !v)}
                                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                    aria-label={showTeacherPassPlain ? 'Hide password' : 'Show password'}
                                >
                                    {showTeacherPassPlain ? <EyeOff size={16} /> : <Eye size={16} />}
                                </button>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                                Confirm New Password
                            </label>
                            <input
                                type={showTeacherPassPlain ? 'text' : 'password'}
                                required
                                minLength={4}
                                value={teacherPassForm.confirmPassword}
                                onChange={(e) => setTeacherPassForm((p) => ({ ...p, confirmPassword: e.target.value }))}
                                placeholder="Type the same password again"
                                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                            />
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setTeacherPassTarget(null)}
                                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                                Close
                            </button>
                            <button
                                type="submit"
                                disabled={isUpdatingTeacherPass}
                                className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                            >
                                {isUpdatingTeacherPass ? 'Saving...' : 'Save New Password'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        )}

        {/* MODAL: Class Timetable Audit & Generation Report */}
        {showGenReport && (
            <div className="fixed inset-0 z-[100] bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-2.5 sm:p-4 animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg w-full max-w-5xl animate-in zoom-in-95 duration-200 border border-slate-200 dark:border-slate-800 max-h-[92vh] flex flex-col overflow-hidden">
                    {/* Header */}
                    <div className="p-4 sm:p-6 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-50/80 dark:bg-slate-900/90">
                        <div className="flex items-start sm:items-center justify-between gap-3 w-full sm:w-auto">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-600/20 font-black shrink-0">
                                    <ShieldCheck size={22} />
                                </div>
                                <div className="min-w-0">
                                    <h3 className="text-lg sm:text-xl font-black text-slate-900 dark:text-slate-100 flex items-center gap-2 flex-wrap">
                                        Class Timetable Completion Audit
                                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                            {computedClassAudits.filter(a => a.status === 'COMPLETE').length}/{computedClassAudits.length} Complete
                                        </span>
                                    </h3>
                                    <p className="text-xs text-slate-500 dark:text-slate-400">Exhaustive per-class curriculum frequency verification and constraint compliance.</p>
                                </div>
                            </div>
                            <button onClick={() => setShowGenReport(false)} className="sm:hidden p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors shrink-0">
                                <X size={20} className="text-slate-400"/>
                            </button>
                        </div>

                        {/* Tabs */}
                        <div className="flex items-center gap-2 w-full sm:w-auto">
                            <div className="flex flex-wrap bg-slate-200/80 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold w-full sm:w-auto">
                                <button
                                    onClick={() => setGenReportTab('AUDIT')}
                                    className={`px-3 py-1.5 rounded-lg transition-all ${genReportTab === 'AUDIT' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
                                >
                                    Class Audit Matrix
                                </button>
                                <button
                                    onClick={() => setGenReportTab('FEASIBILITY')}
                                    className={`px-3 py-1.5 rounded-lg transition-all ${genReportTab === 'FEASIBILITY' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
                                >
                                    Feasibility & Preflight
                                </button>
                                <button
                                    onClick={() => setGenReportTab('LOGS')}
                                    className={`px-3 py-1.5 rounded-lg transition-all ${genReportTab === 'LOGS' ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'}`}
                                >
                                    Solver Logs ({generationLogs.length})
                                </button>
                            </div>
                            <button onClick={() => setShowGenReport(false)} className="hidden sm:inline-flex p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors shrink-0">
                                <X size={20} className="text-slate-400"/>
                            </button>
                        </div>
                    </div>

                    {/* Body */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 custom-scrollbar">
                        {genReportTab === 'AUDIT' && (
                            <div className="space-y-5">
                                {/* Summary KPIs */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 rounded-2xl p-4">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Classes</div>
                                        <div className="text-2xl font-black text-slate-900 dark:text-slate-100 mt-1">{computedClassAudits.length}</div>
                                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">Junior & Senior Cohorts</div>
                                    </div>
                                    <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 rounded-2xl p-4">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">Complete Classes</div>
                                        <div className="text-2xl font-black text-emerald-800 dark:text-emerald-300 mt-1">
                                            {computedClassAudits.filter(a => a.status === 'COMPLETE').length} / {computedClassAudits.length}
                                        </div>
                                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5">38/38 periods filled</div>
                                    </div>
                                    <div className="bg-blue-50 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/60 rounded-2xl p-4">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">Instructional Capacity</div>
                                        <div className="text-2xl font-black text-blue-900 dark:text-blue-300 mt-1">38 Slots</div>
                                        <div className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold mt-0.5">Friday P7 & P8 Worship</div>
                                    </div>
                                    <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/60 rounded-2xl p-4">
                                        <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">Missing Lessons</div>
                                        <div className="text-2xl font-black text-indigo-900 dark:text-indigo-300 mt-1">
                                            {computedClassAudits.reduce((acc, a) => acc + (a.missingLessons || 0), 0)}
                                        </div>
                                        <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">0 Dropped or skipped</div>
                                    </div>
                                </div>

                                {/* Filter input */}
                                <div className="flex items-center justify-between gap-4">
                                    <div className="relative flex-1 max-w-sm">
                                        <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                                        <input
                                            type="text"
                                            placeholder="Search class or stream (e.g. JS1, Science)..."
                                            value={auditClassSearch}
                                            onChange={(e) => setAuditClassSearch(e.target.value)}
                                            className="w-full pl-9 pr-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl text-xs outline-none focus:border-indigo-500 focus:bg-white dark:focus:bg-slate-800 transition"
                                        />
                                    </div>
                                    <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                        Showing {computedClassAudits.filter(a => !auditClassSearch || a.className.toLowerCase().includes(auditClassSearch.toLowerCase()) || a.stream.toLowerCase().includes(auditClassSearch.toLowerCase())).length} of {computedClassAudits.length} classes
                                    </div>
                                </div>

                                {/* Class Audit Table */}
                                <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto bg-white dark:bg-slate-900 shadow-2xs">
                                    <table className="w-full text-left text-xs">
                                        <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                                            <tr>
                                                <th className="py-3 px-4">Class</th>
                                                <th className="py-3 px-3">Stream</th>
                                                <th className="py-3 px-3 text-center">Required</th>
                                                <th className="py-3 px-3 text-center">Scheduled</th>
                                                <th className="py-3 px-3 text-center">Missing</th>
                                                <th className="py-3 px-3 text-center">Empty Slots</th>
                                                <th className="py-3 px-3 text-center">Status</th>
                                                <th className="py-3 px-4">Curriculum Completion Details</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                            {computedClassAudits
                                                .filter(a => !auditClassSearch || a.className.toLowerCase().includes(auditClassSearch.toLowerCase()) || a.stream.toLowerCase().includes(auditClassSearch.toLowerCase()))
                                                .map(audit => (
                                                    <tr key={audit.classId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition">
                                                        <td className="py-3 px-4 font-black text-slate-900 dark:text-slate-100">{audit.className}</td>
                                                        <td className="py-3 px-3">
                                                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                                                                audit.stream === 'SCIENCE' 
                                                                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                                                    : audit.stream === 'BC'
                                                                    ? 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                                                                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                                                            }`}>
                                                                {audit.stream}
                                                            </span>
                                                        </td>
                                                        <td className="py-3 px-3 text-center font-bold text-slate-800 dark:text-slate-200">{audit.requiredLessons}</td>
                                                        <td className="py-3 px-3 text-center font-bold text-emerald-700 dark:text-emerald-400">{audit.scheduledLessons} / 38</td>
                                                        <td className="py-3 px-3 text-center font-bold">
                                                            {audit.missingLessons === 0 ? (
                                                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">0</span>
                                                            ) : (
                                                                <span className="text-red-600 dark:text-red-300 font-bold bg-red-50 dark:bg-red-950/50 px-2 py-0.5 rounded-full">{audit.missingLessons}</span>
                                                            )}
                                                        </td>
                                                        <td className="py-3 px-3 text-center font-medium text-slate-500 dark:text-slate-400">{audit.emptySlots}</td>
                                                        <td className="py-3 px-3 text-center">
                                                            <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase border ${
                                                                audit.status === 'COMPLETE'
                                                                    ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                                                    : audit.status === 'IMPOSSIBLE_CONFIGURATION'
                                                                    ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                                            }`}>
                                                                {audit.status}
                                                            </span>
                                                        </td>
                                                        <td className="py-3 px-4">
                                                            {audit.missingSubjects && audit.missingSubjects.length > 0 ? (
                                                                <span className="text-red-600 dark:text-red-400 font-medium">
                                                                    Missing: {audit.missingSubjects.map(s => `${s.code || s.name} (${s.missing})`).join(', ')}
                                                                </span>
                                                            ) : (
                                                                <span className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1.5">
                                                                    <CheckCircle size={13} className="text-emerald-600 dark:text-emerald-400" /> Full curriculum allocated (100%)
                                                                </span>
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                        {genReportTab === 'FEASIBILITY' && (
                            <div className="space-y-5">
                                <div className="p-4 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-2xl flex items-start gap-3">
                                    <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                                    <div className="text-xs text-indigo-950 dark:text-indigo-100 space-y-1">
                                        <p className="font-extrabold text-sm">Pre-Generation Mathematical Feasibility Check</p>
                                        <p className="text-indigo-800 dark:text-indigo-300">
                                            Before scheduling, the algorithm validates total instructional teaching capacity (38 slots per cohort) against curriculum demands.
                                            Friday periods 7 & 8 are strictly reserved for WORSHIP and excluded from instructional calculations.
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-3">
                                        <h4 className="font-black text-slate-900 dark:text-slate-100 text-sm">Curriculum Capacity Rules</h4>
                                        <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-2">
                                            <li className="flex items-center gap-2">
                                                <CheckCircle size={14} className="text-emerald-600 dark:text-emerald-400" />
                                                <span>Junior Secondary (JS1–JS3): Exactly 38 lessons/week across 15 subjects.</span>
                                            </li>
                                            <li className="flex items-center gap-2">
                                                <CheckCircle size={14} className="text-emerald-600 dark:text-emerald-400" />
                                                <span>Senior Science (SS1–SS3): Exactly 38 lessons/week across 9 subjects.</span>
                                            </li>
                                            <li className="flex items-center gap-2">
                                                <CheckCircle size={14} className="text-emerald-600 dark:text-emerald-400" />
                                                <span>Senior BC (SS1–SS3): Exactly 38 lessons/week across 12 subjects.</span>
                                            </li>
                                            <li className="flex items-center gap-2">
                                                <CheckCircle size={14} className="text-emerald-600 dark:text-emerald-400" />
                                                <span>Friday Worship (P7 & P8): 0 instructional lessons permitted.</span>
                                            </li>
                                        </ul>
                                    </div>

                                    <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-3">
                                        <h4 className="font-black text-slate-900 dark:text-slate-100 text-sm">Candidate Retention Policy</h4>
                                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                            The generator uses lexicographical multi-criteria candidate evaluation. A retry attempt that fails or drops lessons is strictly forbidden from overwriting a previous better timetable candidate.
                                        </p>
                                        <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs space-y-1 font-mono text-slate-700 dark:text-slate-200">
                                            <div>Penalty per missing lesson: 200,000 pts</div>
                                            <div>All-classes-complete bonus: 500,000 pts</div>
                                            <div>Candidate rank: Complete candidates strictly dominate</div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {genReportTab === 'LOGS' && (
                            <div className="h-[420px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800">
                                <LogViewer logs={generationLogs} />
                            </div>
                        )}
                    </div>

                    {/* Footer */}
                    <div className="p-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 rounded-b-2xl flex justify-between items-center">
                        <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                            {computedClassAudits.filter(a => a.status === 'COMPLETE').length} of {computedClassAudits.length} cohorts validated complete.
                        </div>
                        <button onClick={() => setShowGenReport(false)} className="px-6 py-2.5 bg-slate-900 dark:bg-blue-600 text-white rounded-xl font-bold shadow-sm hover:bg-slate-800 dark:hover:bg-blue-700 transition text-xs">
                            Close Audit Report
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* MODAL: Lightning-Fast AI Timetable Diagnostics & Instant Resolution */}
        {showAiAnalysisModal && aiAnalysisResult && (
            <div className="fixed inset-0 z-50 bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-4 animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg w-full max-w-2xl border border-slate-200 dark:border-slate-800 max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                    {/* Header */}
                    <div className="p-4 sm:p-6 md:p-8 bg-slate-900 text-white flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0">
                                <Zap size={22} className="fill-amber-400" />
                            </div>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 mb-1 flex-wrap">
                                    <h3 className="font-black text-lg sm:text-xl text-white">⚡ Lightning AI Diagnostic & Fix</h3>
                                    <span className="text-[10px] font-extrabold uppercase px-2.5 py-0.5 rounded-full bg-indigo-500/30 border border-indigo-400/30 text-indigo-200">
                                        {aiAnalysisResult.slotBudget.level} STREAM
                                    </span>
                                </div>
                                <p className="text-xs text-slate-300">
                                    Real-time capacity verification and rapid conflict solver powered by Gemini AI.
                                </p>
                            </div>
                        </div>
                        <button 
                            onClick={() => setShowAiAnalysisModal(false)}
                            className="p-2 text-slate-400 hover:text-white hover:bg-white/10 rounded-full transition relative z-10 shrink-0"
                        >
                            <X size={20} />
                        </button>
                    </div>

                    {/* Body */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 space-y-6 custom-scrollbar bg-slate-50/50 dark:bg-slate-950/40">
                        {/* Slot Budget Summary Cards */}
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center shadow-xs">
                                <div className="text-[10px] font-black uppercase text-slate-400">Total Spaces</div>
                                <div className="text-xl font-black text-slate-800 dark:text-slate-100 mt-0.5">
                                    {aiAnalysisResult.slotBudget.totalSlots}
                                </div>
                                <div className="text-[10px] text-slate-400">Timetable slots</div>
                            </div>
                            <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center shadow-xs">
                                <div className="text-[10px] font-black uppercase text-slate-400">Assigned Slots</div>
                                <div className={`text-xl font-black mt-0.5 ${
                                    aiAnalysisResult.slotBudget.isOverallocated ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'
                                }`}>
                                    {aiAnalysisResult.slotBudget.assignedSlots}
                                </div>
                                <div className="text-[10px] text-slate-400">Across {aiAnalysisResult.slotBudget.subjectsCount} subjects</div>
                            </div>
                            <div className={`p-4 rounded-2xl border text-center shadow-xs ${
                                aiAnalysisResult.slotBudget.isOverallocated 
                                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300' 
                                    : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                            }`}>
                                <div className="text-[10px] font-black uppercase">
                                    {aiAnalysisResult.slotBudget.isOverallocated ? 'Over Capacity' : 'Spaces Left'}
                                </div>
                                <div className="text-xl font-black mt-0.5">
                                    {aiAnalysisResult.slotBudget.isOverallocated 
                                        ? `+${Math.abs(aiAnalysisResult.slotBudget.remainingSlots)}` 
                                        : aiAnalysisResult.slotBudget.remainingSlots
                                    }
                                </div>
                                <div className="text-[10px] opacity-80">
                                    {aiAnalysisResult.slotBudget.isOverallocated ? 'Need cutting' : 'Available to assign'}
                                </div>
                            </div>
                        </div>

                        {/* Executive AI Summary */}
                        <div className="p-4 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
                            <div className="flex items-center gap-2 text-xs font-black text-slate-800 dark:text-slate-100 uppercase tracking-wider">
                                <Sparkles size={14} className="text-amber-500" />
                                <span>AI Structural Assessment</span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
                                {aiAnalysisResult.summary}
                            </p>
                        </div>

                        {/* Issues Detected */}
                        {aiAnalysisResult.issues && aiAnalysisResult.issues.length > 0 && (
                            <div className="space-y-2">
                                <div className="text-xs font-black uppercase text-slate-400 tracking-wider">
                                    Diagnostics & Bottlenecks ({aiAnalysisResult.issues.length})
                                </div>
                                <div className="space-y-2">
                                    {aiAnalysisResult.issues.map((iss, i) => (
                                        <div key={i} className="p-3 bg-rose-50/80 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-300">
                                            <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                                            <span className="font-semibold">{iss}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Actionable Suggestions & Fixes */}
                        <div className="space-y-3">
                            <div className="text-xs font-black uppercase text-slate-400 tracking-wider">
                                Recommended Action & Lightning Fixes
                            </div>

                            {aiAnalysisResult.suggestions && aiAnalysisResult.suggestions.length > 0 ? (
                                aiAnalysisResult.suggestions.map((sug, i) => (
                                    <div key={sug.id || i} className="p-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="flex items-center gap-2">
                                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                                    sug.severity === 'CRITICAL' 
                                                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300' 
                                                        : sug.severity === 'WARNING'
                                                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                                                            : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                                }`}>
                                                    {sug.severity}
                                                </span>
                                                <h4 className="font-extrabold text-sm text-slate-900 dark:text-slate-100">{sug.title}</h4>
                                            </div>
                                        </div>

                                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed font-medium">
                                            {sug.description}
                                        </p>

                                        {sug.autoFixPayload?.subjectAdjustments && (
                                            <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-700 space-y-1 text-xs text-slate-700 dark:text-slate-200">
                                                <div className="font-bold text-[11px] text-slate-500 dark:text-slate-400 uppercase">Planned Auto-Adjustments:</div>
                                                {sug.autoFixPayload.subjectAdjustments.map((adj, ai) => (
                                                    <div key={ai} className="flex items-center justify-between font-mono text-[11px]">
                                                        <span>{adj.reason}</span>
                                                        <span className="font-bold text-blue-600 dark:text-blue-400">{adj.newPeriodCount} periods/wk</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-100 dark:border-slate-800">
                                            <span className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                                                💡 {sug.recommendedAction}
                                            </span>
                                            {sug.autoFixPayload?.subjectAdjustments && (
                                                <button
                                                    onClick={() => handleApplyAIFix(sug)}
                                                    disabled={applyingAiFix}
                                                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs shadow-sm flex items-center justify-center gap-1.5 shrink-0 transition"
                                                >
                                                    {applyingAiFix ? (
                                                        <>
                                                            <Loader2 size={13} className="animate-spin" />
                                                            <span>Applying...</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Zap size={13} className="fill-white" />
                                                            <span>⚡ Apply Fix Immediately</span>
                                                        </>
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="p-6 bg-emerald-50 dark:bg-emerald-950/40 rounded-2xl border border-emerald-200 dark:border-emerald-800 text-center text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-2">
                                    <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span>Everything looks optimal! No scheduling conflicts or budget deficits detected.</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Footer */}
                    <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                        <span className="text-xs text-slate-400 font-medium">
                            ⚡ Changes apply to all {(aiAnalysisResult.slotBudget.level || 'junior').toLowerCase()} classes simultaneously
                        </span>
                        <button
                            onClick={() => setShowAiAnalysisModal(false)}
                            className="px-5 py-2.5 bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition shadow-xs"
                        >
                            Done
                        </button>
                    </div>
                </div>
            </div>
        )}

        {/* MANDATORY ADMIN PASSWORD HARDENING MODAL */}
        {showMandatoryPasswordModal && (
            <div className="fixed inset-0 bg-slate-950/60 dark:bg-slate-950/80 z-[200] flex items-center justify-center p-4 animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg max-w-md w-full border border-slate-200 dark:border-slate-800 overflow-hidden animate-in zoom-in-95 duration-200">
                    <div className="bg-rose-600 p-6 text-white text-center">
                        <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center">
                            <ShieldAlert size={32} className="text-white" />
                        </div>
                        <h3 className="text-xl font-black tracking-tight">Security Hardening Required</h3>
                        <p className="text-xs text-white/90 font-medium mt-1">Default Administrator Password Detected</p>
                    </div>

                    <form onSubmit={handleSaveMandatoryPassword} className="p-6 space-y-4">
                        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 text-xs text-amber-900 dark:text-amber-200 leading-relaxed space-y-1.5">
                            <div className="font-bold flex items-center gap-1.5 text-amber-950 dark:text-amber-100">
                                <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 shrink-0" />
                                <span>Action Required Before Continuing</span>
                            </div>
                            <p>
                                Your administrative account is required to use a strong personal password before accessing school timetables and faculty records.
                            </p>
                            <p className="font-semibold text-amber-950 dark:text-amber-100">
                                You must create a unique, strong administrator password to proceed.
                            </p>
                        </div>

                        {adminPasswordError && (
                            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-xl text-xs text-red-700 dark:text-red-300 font-semibold flex items-center gap-2">
                                <AlertOctagon size={16} className="text-red-500 dark:text-red-400 shrink-0" />
                                <span>{adminPasswordError}</span>
                            </div>
                        )}

                        <div className="space-y-3">
                            <div>
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                                    New Administrator Password
                                </label>
                                <div className="relative">
                                    <input
                                        type={showAdminPasswordPlain ? "text" : "password"}
                                        value={newAdminPassword}
                                        onChange={e => setNewAdminPassword(e.target.value)}
                                        placeholder="Enter minimum 8 characters"
                                        className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition pr-10"
                                        required
                                        minLength={8}
                                        autoFocus
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShowAdminPasswordPlain(!showAdminPasswordPlain)}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                    >
                                        {showAdminPasswordPlain ? <EyeOff size={16} /> : <Eye size={16} />}
                                    </button>
                                </div>
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                                    Confirm New Password
                                </label>
                                <input
                                    type={showAdminPasswordPlain ? "text" : "password"}
                                    value={confirmAdminPassword}
                                    onChange={e => setConfirmAdminPassword(e.target.value)}
                                    placeholder="Re-enter your new password"
                                    className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl text-sm font-medium outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500 transition"
                                    required
                                    minLength={8}
                                />
                            </div>
                        </div>

                        <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-100 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-300 space-y-1 font-medium">
                            <div className="font-bold text-slate-700 dark:text-slate-200">Security Requirements:</div>
                            <div className="flex items-center gap-1.5">
                                <span className={newAdminPassword.length >= 8 ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-400"}>
                                    {newAdminPassword.length >= 8 ? "✓" : "○"} At least 8 characters
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <span className={newAdminPassword && newAdminPassword === confirmAdminPassword ? "text-emerald-600 dark:text-emerald-400 font-bold" : "text-slate-400"}>
                                    {newAdminPassword && newAdminPassword === confirmAdminPassword ? "✓" : "○"} Passwords match
                                </span>
                            </div>
                        </div>

                        <div className="pt-2 flex flex-col gap-2">
                            <button
                                type="submit"
                                disabled={isUpdatingAdminPassword || newAdminPassword.length < 8 || newAdminPassword !== confirmAdminPassword}
                                className="w-full py-3.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm rounded-xl transition shadow-lg shadow-rose-600/25 flex items-center justify-center gap-2"
                            >
                                {isUpdatingAdminPassword ? (
                                    <>
                                        <Loader2 size={16} className="animate-spin" />
                                        <span>Securing Credentials...</span>
                                    </>
                                ) : (
                                    <>
                                        <Lock size={16} />
                                        <span>Update & Secure Administrator Account</span>
                                    </>
                                )}
                            </button>

                            <button
                                type="button"
                                onClick={handleAdminSignOut}
                                className="w-full py-2.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition flex items-center justify-center gap-1.5"
                            >
                                <LogOut size={14} />
                                <span>Sign Out Instead</span>
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        )}

        {publishConflict && (
            <div className="fixed inset-0 bg-slate-950/60 dark:bg-slate-950/80 z-[99] flex items-center justify-center p-4">
              <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-lg max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 animate-in fade-in zoom-in-95">
                <div className="flex items-center gap-3 text-amber-600 dark:text-amber-400 mb-4">
                  <div className="p-2.5 bg-amber-50 dark:bg-amber-950/50 rounded-xl border border-amber-200 dark:border-amber-800">
                    <AlertTriangle size={24} />
                  </div>
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-slate-100 text-base">Schedule Revision Conflict</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">Active server revision mismatch</p>
                  </div>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 mb-6 leading-relaxed">
                  The server schedule has advanced to <strong className="text-slate-900 dark:text-slate-100 font-semibold">Revision #{publishConflict.currentRevisionId}</strong>. Would you like to overwrite and publish this draft as the authoritative schedule now?
                </p>
                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setPublishConflict(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all"
                  >
                    Cancel & Review
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPublishConflict(null);
                      handlePublishDraft(true);
                    }}
                    disabled={isPublishing}
                    className="px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 active:scale-95 rounded-xl transition-all shadow-sm flex items-center gap-1.5"
                  >
                    {isPublishing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    <span>Overwrite & Publish</span>
                  </button>
                </div>
              </div>
            </div>
        )}

        {toast && (
            <div className="fixed bottom-4 left-4 right-4 sm:left-auto sm:bottom-6 sm:right-6 sm:max-w-sm z-[100] animate-in slide-in-from-right-10 fade-in duration-300 px-4 sm:px-6 py-3.5 sm:py-4 rounded-xl shadow-lg bg-slate-900 dark:bg-slate-800 dark:border dark:border-slate-700 text-white font-bold text-xs sm:text-sm text-center sm:text-left">
                {toast.message}
            </div>
        )}

        {/* About Pentric Modal */}
        {showAboutUsModal && (
            <AboutUsModal
                onClose={() => setShowAboutUsModal(false)}
                onOpenVersionHistory={() => setShowVersionHistoryModal(true)}
                onOpenWhatsNew={async () => {
                    try {
                        const res = await storage.fetchWhatsNew();
                        setWhatsNewPreviewRelease(res?.latestRelease || res?.latestPendingRelease || LATEST_RELEASE);
                    } catch {
                        setWhatsNewPreviewRelease(LATEST_RELEASE);
                    }
                }}
            />
        )}

        {/* What's New Modal (non-blocking, deferred if mandatory password hardening is active) */}
        {!showMandatoryPasswordModal && (whatsNewPreviewRelease || pendingWhatsNewRelease) && (
            <WhatsNewModal
                release={(whatsNewPreviewRelease || pendingWhatsNewRelease)!}
                readOnlyPreview={Boolean(whatsNewPreviewRelease)}
                onDismiss={async (releaseId) => {
                    if (whatsNewPreviewRelease) {
                        setWhatsNewPreviewRelease(null);
                        return;
                    }
                    setPendingWhatsNewRelease(null);
                    await storage.acknowledgeRelease(releaseId, 'DISMISSED').catch(() => {});
                }}
                onExploreHistory={async (releaseId) => {
                    const isPreview = Boolean(whatsNewPreviewRelease);
                    setWhatsNewPreviewRelease(null);
                    setPendingWhatsNewRelease(null);
                    setShowVersionHistoryModal(true);
                    if (!isPreview) {
                        await storage.acknowledgeRelease(releaseId, 'EXPLORED').catch(() => {});
                    }
                }}
            />
        )}

        {/* Complete Version History & Release Comparison Modal */}
        {showVersionHistoryModal && (
            <VersionHistoryModal onClose={() => setShowVersionHistoryModal(false)} />
        )}
    </div>
  );
};
