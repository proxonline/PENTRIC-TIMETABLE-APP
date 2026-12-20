import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit2,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { DAYS } from '../constants';
import {
  AppSettings,
  Class,
  JambAssignment,
  JambConfig,
  JambSubject,
  Room,
  Teacher,
  TimetableGrid,
} from '../types';
import { buildBellSchedule } from '../services/bellSchedule';
import {
  checkJambSubjectDeletion,
  formatJambPeriodTimeLabel,
  getOrphanedJambTeacherIds,
  validateJambAssignment,
} from '../services/jamb';
import { isPlaceholderOrSystemTeacherId } from '../services/clashDetection';

interface JambManagementViewProps {
  config: JambConfig;
  jambSubjects: JambSubject[];
  assignments: JambAssignment[];
  classes: Class[];
  teachers: Teacher[];
  rooms: Room[];
  settings: AppSettings;
  regularGrid: TimetableGrid | null;
  draftGrid?: TimetableGrid | null;
  onSaveConfig: (next: JambConfig) => Promise<void> | void;
  onSaveSubject: (sub: JambSubject) => Promise<void> | void;
  onDeleteSubject: (id: string, cascadeAssignments: boolean) => Promise<void> | void;
  onSaveAssignment: (assignment: JambAssignment) => Promise<void> | void;
  onDeleteAssignment: (id: string) => Promise<void> | void;
  onCleanupOrphanedTeachers?: () => Promise<{ removedCount: number } | void> | void;
  onOpenMasterSchedule?: (classId?: string) => void;
  showToast: (message: string, type?: 'SUCCESS' | 'ALERT' | 'INFO') => void;
  canEdit?: boolean;
}

type JambStepTab = 'SETTINGS' | 'SUBJECTS' | 'SCHEDULE';
type ScheduleViewMode = 'GRID' | 'LIST';

const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const JambManagementView: React.FC<JambManagementViewProps> = ({
  config,
  jambSubjects,
  assignments,
  classes,
  teachers,
  rooms,
  settings,
  regularGrid,
  draftGrid,
  onSaveConfig,
  onSaveSubject,
  onDeleteSubject,
  onSaveAssignment,
  onDeleteAssignment,
  onCleanupOrphanedTeachers,
  onOpenMasterSchedule,
  showToast,
  canEdit = true,
}) => {
  // Start on Subjects when nothing is set up yet so first-time setup feels obvious
  const [activeTab, setActiveTab] = useState<JambStepTab>(() =>
    jambSubjects.length === 0 ? 'SUBJECTS' : 'SCHEDULE'
  );
  const [scheduleView, setScheduleView] = useState<ScheduleViewMode>('GRID');
  const [showQuickSlotEditor, setShowQuickSlotEditor] = useState(false);

  const [settingsDraft, setSettingsDraft] = useState<JambConfig>(() => ({
    ...config,
    days: [...config.days],
    periods: [...config.periods],
  }));
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isCleaningOrphans, setIsCleaningOrphans] = useState(false);
  const [showAdvancedTiming, setShowAdvancedTiming] = useState(() =>
    Boolean(config.startTime || config.periodDuration)
  );

  // Subject Modal State
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subIsShared, setSubIsShared] = useState(false);
  const [subClassIds, setSubClassIds] = useState<string[]>([]);
  const [subTeacherIds, setSubTeacherIds] = useState<string[]>([]);
  const [subPeriodsPerWeek, setSubPeriodsPerWeek] = useState('');
  const [subNotes, setSubNotes] = useState('');
  const [subTeacherSearch, setSubTeacherSearch] = useState('');
  const [showSubjectExtras, setShowSubjectExtras] = useState(false);

  // Delete Subject Confirmation Modal
  const [pendingDeleteSubject, setPendingDeleteSubject] = useState<JambSubject | null>(null);

  // Lesson (Assignment) Modal State
  const [showAssignmentModal, setShowAssignmentModal] = useState(false);
  const [editingAssignmentId, setEditingAssignmentId] = useState<string | null>(null);
  const [asgSubjectId, setAsgSubjectId] = useState('');
  const [asgIsShared, setAsgIsShared] = useState(false);
  const [asgClassIds, setAsgClassIds] = useState<string[]>([]);
  const [asgTeacherIds, setAsgTeacherIds] = useState<string[]>([]);
  const [asgDay, setAsgDay] = useState<number>(0);
  const [asgPeriod, setAsgPeriod] = useState<number>(0);
  const [asgDuration, setAsgDuration] = useState('');
  const [asgStartTime, setAsgStartTime] = useState('');
  const [asgEndTime, setAsgEndTime] = useState('');
  const [asgRoomId, setAsgRoomId] = useState('');
  const [asgNotes, setAsgNotes] = useState('');
  const [asgTeacherSearch, setAsgTeacherSearch] = useState('');
  const [showLessonExtras, setShowLessonExtras] = useState(false);

  const activeRegularGrid = regularGrid || draftGrid || null;
  const bellPeriods = useMemo(() => buildBellSchedule(settings).periods, [settings]);

  const activeTeachers = useMemo(
    () => teachers.filter((t) => t && t.approvalStatus !== 'REJECTED'),
    [teachers]
  );

  const filteredSubTeachers = useMemo(() => {
    const q = subTeacherSearch.trim().toLowerCase();
    if (!q) return activeTeachers;
    return activeTeachers.filter((t) => t.name.toLowerCase().includes(q));
  }, [activeTeachers, subTeacherSearch]);

  const filteredAsgTeachers = useMemo(() => {
    const q = asgTeacherSearch.trim().toLowerCase();
    if (!q) return activeTeachers;
    return activeTeachers.filter((t) => t.name.toLowerCase().includes(q));
  }, [activeTeachers, asgTeacherSearch]);

  const classMap = useMemo(() => new Map(classes.map((c) => [c.id, c])), [classes]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t])), [teachers]);
  const subjectMap = useMemo(() => new Map(jambSubjects.map((s) => [s.id, s])), [jambSubjects]);
  const roomMap = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);

  const orphanedJambTeacherIds = useMemo(
    () => getOrphanedJambTeacherIds(jambSubjects, assignments, teachers),
    [jambSubjects, assignments, teachers]
  );

  const subMissingTeacherIds = useMemo(
    () => subTeacherIds.filter((tid) => !isPlaceholderOrSystemTeacherId(tid) && !teacherMap.has(tid)),
    [subTeacherIds, teacherMap]
  );

  const asgMissingTeacherIds = useMemo(
    () => asgTeacherIds.filter((tid) => !isPlaceholderOrSystemTeacherId(tid) && !teacherMap.has(tid)),
    [asgTeacherIds, teacherMap]
  );

  const formatTeacherLabels = (ids: string[]): string[] => {
    const knownNames: string[] = [];
    let removedCount = 0;
    for (const tid of ids || []) {
      if (isPlaceholderOrSystemTeacherId(tid)) continue;
      const teacher = teacherMap.get(tid);
      if (teacher) knownNames.push(teacher.name);
      else removedCount += 1;
    }
    if (removedCount > 0) {
      knownNames.push(`${removedCount} removed teacher${removedCount === 1 ? '' : 's'}`);
    }
    return knownNames;
  };

  React.useEffect(() => {
    setSettingsDraft({
      ...config,
      days: [...config.days],
      periods: [...config.periods],
    });
  }, [config]);

  const displayDays = useMemo(() => {
    const base = config.days.length > 0 ? config.days : [0, 1, 2, 3, 4];
    const used = assignments.map((a) => a.day);
    return Array.from(new Set([...base, ...used])).sort((a, b) => a - b);
  }, [config.days, assignments]);

  const displayPeriods = useMemo(() => {
    const base = config.periods.length > 0 ? config.periods : [0, 1];
    const used = assignments.map((a) => a.period);
    return Array.from(new Set([...base, ...used])).sort((a, b) => a - b);
  }, [config.periods, assignments]);

  const activePeriodLabel = useMemo(() => {
    const active = config.periods.length > 0 ? config.periods : [0, 1];
    return `${active.map((p) => `P${p + 1}`).join(', ')} (${active.length}/day)`;
  }, [config.periods]);

  const step1Summary = useMemo(() => {
    const daysToShow = config.days.length > 0 ? config.days : [0, 1, 2, 3, 4];
    const periodsToShow = config.periods.length > 0 ? config.periods : [0, 1];
    const dayText =
      daysToShow.length === 5 && daysToShow.every((d, i) => d === i)
        ? 'Mon–Fri'
        : daysToShow.map((d) => DAY_SHORT[d] || `D${d + 1}`).join(', ');
    const periodText = periodsToShow.map((p) => `P${p + 1}`).join(', ');
    return `${dayText} · ${periodText} (${periodsToShow.length}/day)`;
  }, [config.days, config.periods]);

  const candidateValidation = useMemo(() => {
    if (!showAssignmentModal) return null;
    const durationNum = Number(asgDuration);
    return validateJambAssignment({
      candidate: {
        id: editingAssignmentId || undefined,
        jambSubjectId: asgSubjectId,
        isShared: asgIsShared,
        classIds: asgClassIds,
        teacherIds: asgTeacherIds,
        day: asgDay,
        period: asgPeriod,
        durationMinutes: Number.isFinite(durationNum) && durationNum >= 15 ? durationNum : undefined,
        startTimeLabel: asgStartTime.trim() || undefined,
        endTimeLabel: asgEndTime.trim() || undefined,
        roomId: asgRoomId || undefined,
        notes: asgNotes.trim() || undefined,
      },
      config,
      jambSubjects,
      existingAssignments: assignments,
      regularGrid: activeRegularGrid,
      classes,
      teachers,
    });
  }, [
    showAssignmentModal,
    editingAssignmentId,
    asgSubjectId,
    asgIsShared,
    asgClassIds,
    asgTeacherIds,
    asgDay,
    asgPeriod,
    asgDuration,
    asgStartTime,
    asgEndTime,
    asgRoomId,
    asgNotes,
    config,
    jambSubjects,
    assignments,
    activeRegularGrid,
    classes,
    teachers,
  ]);

  const hasSettingsChanges = useMemo(() => {
    return (
      JSON.stringify([...settingsDraft.days].sort()) !== JSON.stringify([...config.days].sort()) ||
      JSON.stringify([...settingsDraft.periods].sort()) !== JSON.stringify([...config.periods].sort()) ||
      (settingsDraft.startTime || '') !== (config.startTime || '') ||
      (settingsDraft.periodDuration || 0) !== (config.periodDuration || 0) ||
      Boolean(settingsDraft.allowNonAssociatedTeacherView) !== Boolean(config.allowNonAssociatedTeacherView)
    );
  }, [settingsDraft, config]);

  const handleToggleMasterEnabled = async () => {
    if (!canEdit) return;
    const next: JambConfig = {
      ...config,
      enabled: !config.enabled,
      updatedAt: Date.now(),
    };
    await onSaveConfig(next);
    showToast(
      next.enabled
        ? 'JAMB lessons are now shown on class and teacher timetables.'
        : 'JAMB lessons are now hidden. Your saved lessons are safe.',
      'INFO'
    );
  };

  const handleSaveSettingsDraft = async () => {
    if (!canEdit) return;
    setIsSavingConfig(true);
    try {
      await onSaveConfig({
        ...settingsDraft,
        updatedAt: Date.now(),
      });
      showToast('JAMB settings saved.', 'SUCCESS');
    } catch (err: any) {
      showToast(err?.message || 'Could not save JAMB settings.', 'ALERT');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const openCreateSubject = () => {
    setEditingSubjectId(null);
    setSubName('');
    setSubCode('');
    setSubIsShared(false);
    setSubClassIds([]);
    setSubTeacherIds([]);
    setSubPeriodsPerWeek('');
    setSubNotes('');
    setSubTeacherSearch('');
    setShowSubjectExtras(false);
    setShowSubjectModal(true);
  };

  const openEditSubject = (sub: JambSubject) => {
    setEditingSubjectId(sub.id);
    setSubName(sub.name);
    setSubCode(sub.code || '');
    setSubIsShared(sub.isShared);
    setSubClassIds([...sub.participatingClassIds]);
    setSubTeacherIds([...sub.assignedTeacherIds]);
    setSubPeriodsPerWeek(sub.defaultPeriodsPerWeek ? String(sub.defaultPeriodsPerWeek) : '');
    setSubNotes(sub.notes || '');
    setSubTeacherSearch('');
    setShowSubjectExtras(Boolean(sub.code || sub.defaultPeriodsPerWeek || sub.notes));
    setShowSubjectModal(true);
  };

  const handleSubmitSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = subName.trim();
    if (!cleanName) {
      showToast('Please enter a subject name.', 'ALERT');
      return;
    }
    const existing = editingSubjectId ? subjectMap.get(editingSubjectId) : undefined;
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    const id = existing?.id || `jamb_${slug || 'sub'}_${Date.now().toString(36)}`;
    const parsedPeriods = Number(subPeriodsPerWeek);
    const cleanTeacherIds = subTeacherIds.filter(
      (tid) => !isPlaceholderOrSystemTeacherId(tid) && teacherMap.has(tid)
    );
    const payload: JambSubject = {
      id,
      name: cleanName,
      code: subCode.trim().toUpperCase() || cleanName.slice(0, 4).toUpperCase(),
      isShared: subIsShared,
      participatingClassIds: [...subClassIds],
      assignedTeacherIds: cleanTeacherIds,
      ...(Number.isFinite(parsedPeriods) && parsedPeriods > 0
        ? { defaultPeriodsPerWeek: Math.round(parsedPeriods) }
        : {}),
      notes: subNotes.trim() || undefined,
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    try {
      await onSaveSubject(payload);
      setShowSubjectModal(false);
      showToast(
        existing ? `Updated "${payload.name}".` : `Added "${payload.name}". You can now place it on the timetable.`,
        'SUCCESS'
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not save JAMB subject.', 'ALERT');
    }
  };

  const openCreateAssignment = (presetDay?: number, presetPeriod?: number, presetSubjectId?: string) => {
    if (jambSubjects.length === 0) {
      showToast('Add a JAMB subject first, then put it on the timetable.', 'INFO');
      setActiveTab('SUBJECTS');
      return;
    }
    const chosenSub = (presetSubjectId && subjectMap.get(presetSubjectId)) || jambSubjects[0];
    setEditingAssignmentId(null);
    setAsgSubjectId(chosenSub.id);
    setAsgIsShared(chosenSub.isShared);
    setAsgClassIds([...chosenSub.participatingClassIds]);
    setAsgTeacherIds([...chosenSub.assignedTeacherIds]);
    setAsgDay(presetDay !== undefined ? presetDay : config.days.length > 0 ? config.days[0] : 0);
    setAsgPeriod(presetPeriod !== undefined ? presetPeriod : config.periods.length > 0 ? config.periods[0] : 0);
    setAsgDuration(config.periodDuration ? String(config.periodDuration) : '');
    setAsgStartTime('');
    setAsgEndTime('');
    setAsgRoomId('');
    setAsgNotes('');
    setAsgTeacherSearch('');
    setShowLessonExtras(false);
    setShowAssignmentModal(true);
  };

  const openEditAssignment = (assignment: JambAssignment) => {
    setEditingAssignmentId(assignment.id);
    setAsgSubjectId(assignment.jambSubjectId);
    setAsgIsShared(assignment.isShared);
    setAsgClassIds([...assignment.classIds]);
    setAsgTeacherIds([...assignment.teacherIds]);
    setAsgDay(assignment.day);
    setAsgPeriod(assignment.period);
    setAsgDuration(assignment.durationMinutes ? String(assignment.durationMinutes) : '');
    setAsgStartTime(assignment.startTimeLabel || '');
    setAsgEndTime(assignment.endTimeLabel || '');
    setAsgRoomId(assignment.roomId || '');
    setAsgNotes(assignment.notes || '');
    setAsgTeacherSearch('');
    setShowLessonExtras(
      Boolean(
        assignment.durationMinutes ||
          assignment.startTimeLabel ||
          assignment.endTimeLabel ||
          assignment.roomId ||
          assignment.notes
      )
    );
    setShowAssignmentModal(true);
  };

  const handleSubjectSelectChange = (newSubjectId: string) => {
    setAsgSubjectId(newSubjectId);
    const sub = subjectMap.get(newSubjectId);
    if (sub && !editingAssignmentId) {
      setAsgIsShared(sub.isShared);
      setAsgClassIds([...sub.participatingClassIds]);
      setAsgTeacherIds([...sub.assignedTeacherIds]);
    }
  };

  const handleSubmitAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!candidateValidation?.valid) {
      showToast(
        candidateValidation?.errors[0]?.message || 'Please fix the clash shown above before saving.',
        'ALERT'
      );
      return;
    }
    const existing = editingAssignmentId
      ? assignments.find((a) => a.id === editingAssignmentId)
      : undefined;
    const durationNum = Number(asgDuration);
    const cleanTeacherIds = asgTeacherIds.filter(
      (tid) => !isPlaceholderOrSystemTeacherId(tid) && teacherMap.has(tid)
    );
    const payload: JambAssignment = {
      id: existing?.id || `jamb_asg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      jambSubjectId: asgSubjectId,
      isShared: asgIsShared && asgClassIds.length > 1,
      classIds: [...asgClassIds],
      teacherIds: cleanTeacherIds,
      day: asgDay,
      period: asgPeriod,
      ...(Number.isFinite(durationNum) && durationNum >= 15
        ? { durationMinutes: Math.round(durationNum) }
        : {}),
      ...(asgStartTime.trim() ? { startTimeLabel: asgStartTime.trim() } : {}),
      ...(asgEndTime.trim() ? { endTimeLabel: asgEndTime.trim() } : {}),
      ...(asgRoomId ? { roomId: asgRoomId } : {}),
      ...(asgNotes.trim() ? { notes: asgNotes.trim() } : {}),
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
    try {
      await onSaveAssignment(payload);
      setShowAssignmentModal(false);
      setActiveTab('SCHEDULE');
      showToast(
        existing ? 'Lesson updated for all linked classes.' : 'Lesson added to the timetable.',
        'SUCCESS'
      );
    } catch (err: any) {
      showToast(err?.message || 'Could not save JAMB lesson.', 'ALERT');
    }
  };

  const toggleIdInList = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const toggleNumberInList = (list: number[], val: number, setter: (next: number[]) => void) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val].sort((a, b) => a - b));
  };

  const deleteCheck = pendingDeleteSubject
    ? checkJambSubjectDeletion(pendingDeleteSubject.id, assignments)
    : null;

  const lessonSummaryText = useMemo(() => {
    const subName = subjectMap.get(asgSubjectId)?.name || 'Select a subject';
    const dayName = DAYS[asgDay] || `Day ${asgDay + 1}`;
    const durationNum = Number(asgDuration);
    const timeText = formatJambPeriodTimeLabel(asgPeriod, config, settings, {
      durationMinutes: Number.isFinite(durationNum) && durationNum >= 15 ? durationNum : undefined,
      startTimeLabel: asgStartTime.trim() || undefined,
      endTimeLabel: asgEndTime.trim() || undefined,
    });
    const classNames = asgClassIds.map((id) => classMap.get(id)?.name || id);
    const teacherNames = formatTeacherLabels(asgTeacherIds);
    const classLabel =
      classNames.length === 0
        ? 'no class picked yet'
        : asgIsShared && classNames.length > 1
          ? `${classNames.join(' + ')} together`
          : classNames.join(', ');
    const teacherLabel = teacherNames.length === 0 ? 'no teacher yet' : teacherNames.join(', ');
    return `${subName} on ${dayName}, Period ${asgPeriod + 1} (${timeText}) for ${classLabel} · Teacher: ${teacherLabel}`;
  }, [
    subjectMap,
    asgSubjectId,
    asgDay,
    asgPeriod,
    asgDuration,
    asgStartTime,
    asgEndTime,
    asgClassIds,
    asgIsShared,
    asgTeacherIds,
    config,
    settings,
    classMap,
    teacherMap,
  ]);

  const sortedAssignments = useMemo(
    () =>
      assignments
        .slice()
        .sort((a, b) => (a.day !== b.day ? a.day - b.day : a.period - b.period)),
    [assignments]
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-200 max-w-6xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            JAMB Lessons
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            <span className={config.enabled ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-slate-600 dark:text-slate-400 font-medium'}>
              {config.enabled ? 'Visible on timetables' : 'Hidden from timetables'}
            </span>
            <span className="mx-2 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span className="tabular-nums">{jambSubjects.length} {jambSubjects.length === 1 ? 'subject' : 'subjects'}</span>
            <span className="mx-2 text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span className="tabular-nums">{assignments.length} {assignments.length === 1 ? 'lesson' : 'lessons'}</span>
          </p>
        </div>

        {canEdit && (
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleMasterEnabled}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              {config.enabled ? 'Hide from Timetables' : 'Show on Timetables'}
            </button>
            <button
              type="button"
              onClick={() => openCreateAssignment()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus size={16} />
              <span>Add Lesson</span>
            </button>
          </div>
        )}
      </div>

      {/* Off Notice (calm, clear) */}
      {!config.enabled && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-sm text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={17} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              Teachers and students cannot see JAMB lessons yet. You can set everything up first, then click <strong>Show on Timetables</strong> when ready.
            </span>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={handleToggleMasterEnabled}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              Show Now
            </button>
          )}
        </div>
      )}

      {/* Orphaned / Removed Teacher Reference Banner */}
      {canEdit && orphanedJambTeacherIds.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-sm text-amber-900 dark:text-amber-200">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={17} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>
                {orphanedJambTeacherIds.length} removed teacher reference{orphanedJambTeacherIds.length === 1 ? ' is' : 's are'}
              </strong>{' '}
              still attached to saved JAMB subjects or lessons. Clean them up so old teacher accounts never linger on schedules.
            </span>
          </div>
          <button
            type="button"
            disabled={isCleaningOrphans || !onCleanupOrphanedTeachers}
            onClick={async () => {
              if (!onCleanupOrphanedTeachers) return;
              setIsCleaningOrphans(true);
              try {
                const res = await onCleanupOrphanedTeachers();
                const count = res && typeof res.removedCount === 'number' ? res.removedCount : orphanedJambTeacherIds.length;
                showToast(
                  count > 0
                    ? `Removed ${count} missing teacher reference${count === 1 ? '' : 's'}.`
                    : 'No missing teacher references remained.',
                  'SUCCESS'
                );
              } catch (err: any) {
                showToast(err?.message || 'Could not remove missing teacher references.', 'ALERT');
              } finally {
                setIsCleaningOrphans(false);
              }
            }}
            className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isCleaningOrphans ? 'Cleaning...' : 'Remove Missing Teachers'}
          </button>
        </div>
      )}

      {/* 3-Step Guide Strip (also serves as navigation) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {[
          {
            id: 'SETTINGS' as const,
            step: '1. Days & Times',
            detail: step1Summary,
            done: config.days.length > 0 || config.periods.length > 0,
          },
          {
            id: 'SUBJECTS' as const,
            step: '2. JAMB Subjects',
            detail:
              jambSubjects.length === 0
                ? 'Add your subjects first'
                : `${jambSubjects.length} subject${jambSubjects.length === 1 ? '' : 's'} added`,
            done: jambSubjects.length > 0,
          },
          {
            id: 'SCHEDULE' as const,
            step: '3. Weekly Timetable',
            detail:
              assignments.length === 0
                ? 'Place lessons on days & periods'
                : `${assignments.length} lesson${assignments.length === 1 ? '' : 's'} placed`,
            done: assignments.length > 0,
          },
        ].map((item) => {
          const isCurrent = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`text-left p-4 rounded-xl border transition cursor-pointer ${
                isCurrent
                  ? 'bg-white dark:bg-slate-900 border-indigo-500 dark:border-indigo-400 ring-1 ring-indigo-500/20'
                  : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-900'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`text-sm font-semibold ${
                    isCurrent
                      ? 'text-indigo-700 dark:text-indigo-300'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  {item.step}
                </span>
                {item.done && (
                  <Check size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate tabular-nums">
                {item.detail}
              </div>
            </button>
          );
        })}
      </div>

      {/* STEP 1: DAYS & TIMES */}
      {activeTab === 'SETTINGS' && (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-6 space-y-7">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Which days do you hold JAMB?
              </h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setSettingsDraft((prev) => ({ ...prev, days: [0, 1, 2, 3, 4] }))
                  }
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Use Mon–Fri
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Click any day to turn it on or off. Defaults to Monday–Friday and is always editable.
            </p>
            <div className="flex flex-wrap gap-2 mt-3">
              {DAYS.map((day, idx) => {
                const active = settingsDraft.days.includes(idx);
                return (
                  <button
                    key={day}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      toggleNumberInList(settingsDraft.days, idx, (days) =>
                        setSettingsDraft((prev) => ({ ...prev, days }))
                      )
                    }
                    className={`px-4 py-2 rounded-lg text-sm font-medium border transition whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Which periods are for JAMB?
              </h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setSettingsDraft((prev) => ({ ...prev, periods: [0, 1] }))
                  }
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Use Period 1 &amp; 2 (2/day)
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              By default, JAMB uses Period 1 and Period 2 (2 periods per day). Click any period below to add or change them anytime.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
              {bellPeriods.map((bp) => {
                const active = settingsDraft.periods.includes(bp.index);
                return (
                  <button
                    key={bp.index}
                    type="button"
                    disabled={!canEdit}
                    onClick={() =>
                      toggleNumberInList(settingsDraft.periods, bp.index, (periods) =>
                        setSettingsDraft((prev) => ({ ...prev, periods }))
                      )
                    }
                    className={`p-3 rounded-lg border text-left transition cursor-pointer ${
                      active
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="text-sm font-semibold">{bp.label}</div>
                    <div className="text-xs opacity-80 tabular-nums mt-0.5">{bp.time}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-6 border-t border-slate-100 dark:border-slate-800">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={Boolean(settingsDraft.allowNonAssociatedTeacherView)}
                onChange={(e) =>
                  setSettingsDraft((prev) => ({
                    ...prev,
                    allowNonAssociatedTeacherView: e.target.checked,
                  }))
                }
                className="w-4 h-4 mt-1 accent-indigo-600 shrink-0"
              />
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Let all teachers view the JAMB schedule
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Leave unchecked so only teachers who teach JAMB — or who teach those classes — can see it. Viewing never adds extra teaching periods.
                </p>
              </div>
            </label>
          </div>

          <div className="pt-6 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setShowAdvancedTiming((v) => !v)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <span>Use different start time or lesson length (optional)</span>
              {showAdvancedTiming ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {showAdvancedTiming && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4 max-w-xl">
                <div>
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block mb-1.5">
                    Start time
                  </label>
                  <input
                    type="time"
                    disabled={!canEdit}
                    value={settingsDraft.startTime || ''}
                    onChange={(e) =>
                      setSettingsDraft((prev) => ({
                        ...prev,
                        startTime: e.target.value || undefined,
                      }))
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300 block mb-1.5">
                    Minutes per lesson
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={180}
                    disabled={!canEdit}
                    placeholder={`School default (${settings.periodDuration || 40} min)`}
                    value={settingsDraft.periodDuration || ''}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setSettingsDraft((prev) => ({
                        ...prev,
                        periodDuration: Number.isFinite(n) && n >= 15 ? n : undefined,
                      }));
                    }}
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 tabular-nums"
                  />
                </div>
              </div>
            )}
          </div>

          {canEdit && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {hasSettingsChanges ? 'You have unsaved changes.' : 'All changes saved.'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('SUBJECTS')}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  Next: Subjects
                </button>
                <button
                  type="button"
                  disabled={isSavingConfig}
                  onClick={handleSaveSettingsDraft}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium disabled:opacity-60 whitespace-nowrap cursor-pointer"
                >
                  <Save size={15} />
                  <span>{isSavingConfig ? 'Saving...' : 'Save Settings'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STEP 2: JAMB SUBJECTS */}
      {activeTab === 'SUBJECTS' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Your JAMB Subjects
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Add only the subjects your school offers, and choose whether classes sit together or separately.
              </p>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={openCreateSubject}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus size={15} />
                <span>Add Subject</span>
              </button>
            )}
          </div>

          {jambSubjects.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-3">
              <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                No JAMB subjects yet
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Start by adding subjects your students prepare for — for example English, Mathematics, Physics, or Economics. Then place them on the weekly timetable.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={openCreateSubject}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
                >
                  <Plus size={16} />
                  <span>Add Your First Subject</span>
                </button>
              )}
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {jambSubjects.map((sub) => {
                const linkedCount = assignments.filter((a) => a.jambSubjectId === sub.id).length;
                const classLabels = sub.participatingClassIds.map((cid) => classMap.get(cid)?.name || cid);
                const teacherLabels = formatTeacherLabels(sub.assignedTeacherIds);
                return (
                  <div
                    key={sub.id}
                    className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {sub.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className={sub.isShared ? 'text-indigo-700 dark:text-indigo-300 font-medium' : 'text-slate-600 dark:text-slate-300'}>
                          {sub.isShared ? 'Combined classes' : 'One class at a time'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {classLabels.length > 0 ? classLabels.join(sub.isShared ? ' + ' : ', ') : 'No class chosen'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {linkedCount === 0
                            ? 'Not on timetable yet'
                            : `${linkedCount} lesson${linkedCount === 1 ? '' : 's'} scheduled`}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-400">
                        Teacher{teacherLabels.length === 1 ? '' : 's'}:{' '}
                        {teacherLabels.length > 0 ? teacherLabels.join(', ') : 'None assigned yet'}
                      </div>
                    </div>

                    {canEdit && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openCreateAssignment(undefined, undefined, sub.id)}
                          className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          Place on Timetable
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditSubject(sub)}
                          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                          title="Edit subject"
                        >
                          <Edit2 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteSubject(sub)}
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                          title="Delete subject"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* STEP 3: WEEKLY TIMETABLE */}
      {activeTab === 'SCHEDULE' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Weekly JAMB Timetable
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Showing {activePeriodLabel} · {canEdit ? (
                  <button
                    type="button"
                    onClick={() => setShowQuickSlotEditor((v) => !v)}
                    className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    {showQuickSlotEditor ? 'Close period editor' : 'Edit periods or days'}
                  </button>
                ) : (
                  'Managed by admin'
                )}
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg shrink-0 self-start sm:self-auto">
              <button
                type="button"
                onClick={() => setScheduleView('GRID')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap cursor-pointer ${
                  scheduleView === 'GRID'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Grid View
              </button>
              <button
                type="button"
                onClick={() => setScheduleView('LIST')}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap cursor-pointer ${
                  scheduleView === 'LIST'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                List View
              </button>
            </div>
          </div>

          {canEdit && showQuickSlotEditor && (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    JAMB periods per day
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsDraft((prev) => ({ ...prev, periods: [0, 1] }))
                    }
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Reset to Period 1 &amp; 2
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {bellPeriods.map((bp) => {
                    const active = settingsDraft.periods.includes(bp.index);
                    return (
                      <button
                        key={bp.index}
                        type="button"
                        onClick={() =>
                          toggleNumberInList(settingsDraft.periods, bp.index, (periods) =>
                            setSettingsDraft((prev) => ({ ...prev, periods }))
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        P{bp.index + 1}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    JAMB days
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSettingsDraft((prev) => ({ ...prev, days: [0, 1, 2, 3, 4] }))
                    }
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    Mon–Fri
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map((day, idx) => {
                    const active = settingsDraft.days.includes(idx);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          toggleNumberInList(settingsDraft.days, idx, (days) =>
                            setSettingsDraft((prev) => ({ ...prev, days }))
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {DAY_SHORT[idx] || day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsDraft({
                      ...config,
                      days: [...config.days],
                      periods: [...config.periods],
                    });
                    setShowQuickSlotEditor(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingConfig}
                  onClick={async () => {
                    await handleSaveSettingsDraft();
                    setShowQuickSlotEditor(false);
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                >
                  {isSavingConfig ? 'Saving...' : 'Save Periods & Days'}
                </button>
              </div>
            </div>
          )}

          {jambSubjects.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-3">
              <div className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Add subjects before filling the timetable
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Once you add a few JAMB subjects in Step 2, you can place them into any day and period here.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('SUBJECTS')}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
              >
                Go to Step 2: JAMB Subjects
              </button>
            </div>
          ) : scheduleView === 'GRID' ? (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto custom-scrollbar">
                <table className="w-full border-collapse text-left min-w-[680px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/60 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <th className="p-3 border-b border-r border-slate-200 dark:border-slate-700 w-24">
                        Day
                      </th>
                      {displayPeriods.map((pIdx) => (
                        <th
                          key={pIdx}
                          className="p-3 border-b border-r last:border-r-0 border-slate-200 dark:border-slate-700 text-center min-w-[160px]"
                        >
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            Period {pIdx + 1}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {formatJambPeriodTimeLabel(pIdx, config, settings)}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {displayDays.map((dIdx) => (
                      <tr key={dIdx} className="border-b last:border-b-0 border-slate-200 dark:border-slate-700">
                        <td className="p-3 border-r border-slate-200 dark:border-slate-700 font-semibold text-sm text-slate-800 dark:text-slate-200 bg-slate-50/50 dark:bg-slate-800/30 align-top">
                          {DAYS[dIdx] || `Day ${dIdx + 1}`}
                        </td>
                        {displayPeriods.map((pIdx) => {
                          const slotLessons = assignments.filter(
                            (a) => a.day === dIdx && a.period === pIdx
                          );
                          return (
                            <td
                              key={pIdx}
                              className="p-2.5 border-r last:border-r-0 border-slate-200 dark:border-slate-700 align-top"
                            >
                              <div className="space-y-2 min-h-[72px]">
                                {slotLessons.map((asg) => {
                                  const sub = subjectMap.get(asg.jambSubjectId);
                                  const isCombined = asg.isShared && asg.classIds.length > 1;
                                  const classNames = asg.classIds
                                    .map((cid) => classMap.get(cid)?.name || cid)
                                    .join(isCombined ? ' + ' : ', ');
                                  const teacherNames = formatTeacherLabels(asg.teacherIds).join(', ');
                                  return (
                                    <div
                                      key={asg.id}
                                      onClick={() => canEdit && openEditAssignment(asg)}
                                      className={`group relative w-full text-left p-2.5 rounded-lg border transition ${
                                        isCombined
                                          ? 'bg-indigo-50/80 border-indigo-200 text-indigo-950 dark:bg-indigo-950/40 dark:border-indigo-700 dark:text-indigo-100'
                                          : 'bg-slate-50 border-slate-200 text-slate-900 dark:bg-slate-800/70 dark:border-slate-700 dark:text-slate-100'
                                      } ${canEdit ? 'cursor-pointer hover:border-indigo-400 dark:hover:border-indigo-500' : 'cursor-default'}`}
                                    >
                                      <div className="flex items-start justify-between gap-1.5">
                                        <div className="text-xs font-semibold truncate">
                                          {sub?.name || asg.jambSubjectId}
                                        </div>
                                        {canEdit && (
                                          <button
                                            type="button"
                                            title="Delete lesson"
                                            aria-label={`Delete ${sub?.name || 'JAMB lesson'}`}
                                            onClick={async (e) => {
                                              e.stopPropagation();
                                              try {
                                                await onDeleteAssignment(asg.id);
                                                showToast('Lesson removed from the timetable.', 'INFO');
                                              } catch (err: any) {
                                                showToast(err?.message || 'Could not delete lesson.', 'ALERT');
                                              }
                                            }}
                                            className="p-1 -m-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-400 dark:hover:bg-rose-950/50 transition shrink-0 cursor-pointer"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        )}
                                      </div>
                                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                        {isCombined ? `Combined: ${classNames}` : classNames || 'No class'}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                        {teacherNames || 'No teacher yet'}
                                      </div>
                                    </div>
                                  );
                                })}
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => openCreateAssignment(dIdx, pIdx)}
                                    className="w-full py-1.5 rounded-lg border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-400 hover:text-indigo-600 hover:border-indigo-300 dark:hover:text-indigo-400 transition cursor-pointer"
                                  >
                                    {slotLessons.length === 0 ? '+ Add lesson' : '+ Add another'}
                                  </button>
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              {sortedAssignments.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No lessons placed yet. Click <strong>Add Lesson</strong> above to schedule one.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse min-w-[640px]">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300">
                        <th className="py-3 px-4">Day &amp; Time</th>
                        <th className="py-3 px-4">Subject</th>
                        <th className="py-3 px-4">Classes</th>
                        <th className="py-3 px-4">Teacher</th>
                        <th className="py-3 px-4">Type</th>
                        {canEdit && <th className="py-3 px-4 text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                      {sortedAssignments.map((asg) => {
                        const sub = subjectMap.get(asg.jambSubjectId);
                        const isCombined = asg.isShared && asg.classIds.length > 1;
                        const classNames = asg.classIds
                          .map((cid) => classMap.get(cid)?.name || cid)
                          .join(isCombined ? ' + ' : ', ');
                        const teacherNames = formatTeacherLabels(asg.teacherIds).join(', ');
                        const timeLabel = formatJambPeriodTimeLabel(asg.period, config, settings, asg);
                        const roomName = asg.roomId ? roomMap.get(asg.roomId)?.name || asg.roomId : '';
                        return (
                          <tr
                            key={asg.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition"
                          >
                            <td className="py-3 px-4 whitespace-nowrap">
                              <div className="font-medium text-slate-900 dark:text-slate-100">
                                {DAYS[asg.day]} · P{asg.period + 1}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                                {timeLabel}
                                {roomName ? ` · ${roomName}` : ''}
                              </div>
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                              {sub?.name || asg.jambSubjectId}
                            </td>
                            <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                              {classNames || 'None'}
                            </td>
                            <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                              {teacherNames || 'Unassigned'}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {isCombined ? 'Combined' : 'One class'}
                            </td>
                            {canEdit && (
                              <td className="py-3 px-4 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditAssignment(asg)}
                                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 cursor-pointer"
                                  title="Edit lesson"
                                >
                                  <Edit2 size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      await onDeleteAssignment(asg.id);
                                      showToast('Lesson removed from all linked classes.', 'INFO');
                                    } catch (err: any) {
                                      showToast(err?.message || 'Could not delete lesson.', 'ALERT');
                                    }
                                  }}
                                  className="p-1.5 ml-1 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-400 dark:hover:text-rose-400 dark:hover:bg-rose-950/40 cursor-pointer"
                                  title="Delete lesson"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODAL: Add / Edit Subject */}
      {showSubjectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editingSubjectId ? 'Edit JAMB Subject' : 'Add JAMB Subject'}
              </h3>
              <button
                type="button"
                onClick={() => setShowSubjectModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitSubject} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
              <div>
                <label className="text-sm font-medium text-slate-800 dark:text-slate-200 block mb-1.5">
                  Subject name
                </label>
                <input
                  required
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="For example: JAMB English, JAMB Physics"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                  How do students attend this lesson?
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setSubIsShared(false)}
                    className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                      !subIsShared
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-400'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      One class at a time
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Separate lesson for each class (e.g. Physics for SS3 Science).
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubIsShared(true)}
                    className={`p-3.5 rounded-xl border text-left transition cursor-pointer ${
                      subIsShared
                        ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40 dark:border-indigo-400'
                        : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Combined classes
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      One shared lesson attended together (e.g. SS3 Science + SS3 BC).
                    </div>
                  </button>
                </div>
              </div>

              <div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                  Which classes take it?{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                    ({subClassIds.length} picked)
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto">
                  {classes.map((cls) => {
                    const selected = subClassIds.includes(cls.id);
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        onClick={() => toggleIdInList(subClassIds, cls.id, setSubClassIds)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          selected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {cls.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Who teaches it?{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                      ({subTeacherIds.length - subMissingTeacherIds.length} picked)
                    </span>
                  </div>
                </div>
                {subMissingTeacherIds.length > 0 && (
                  <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200">
                    <span>
                      {subMissingTeacherIds.length} removed teacher reference{subMissingTeacherIds.length === 1 ? ' is' : 's are'} still linked to this subject.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSubTeacherIds((prev) =>
                          prev.filter((tid) => !isPlaceholderOrSystemTeacherId(tid) && teacherMap.has(tid))
                        )
                      }
                      className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100 whitespace-nowrap cursor-pointer"
                    >
                      Remove missing
                    </button>
                  </div>
                )}
                {activeTeachers.length > 8 && (
                  <div className="relative mb-2">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={subTeacherSearch}
                      onChange={(e) => setSubTeacherSearch(e.target.value)}
                      placeholder="Search teacher name..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                  {filteredSubTeachers.length === 0 ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400 col-span-full py-2">
                      {activeTeachers.length === 0 ? 'No teachers added yet.' : 'No matching teacher.'}
                    </span>
                  ) : (
                    filteredSubTeachers.map((t) => {
                      const selected = subTeacherIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleIdInList(subTeacherIds, t.id, setSubTeacherIds)}
                          className={`px-3 py-2 rounded-lg text-xs font-medium border text-left truncate transition cursor-pointer ${
                            selected
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {t.name}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowSubjectExtras((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <span>More options (short code, note)</span>
                  {showSubjectExtras ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {showSubjectExtras && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                    <div>
                      <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                        Short code
                      </label>
                      <input
                        value={subCode}
                        onChange={(e) => setSubCode(e.target.value)}
                        placeholder="e.g. JENG"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 uppercase"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                        Lessons/week
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={subPeriodsPerWeek}
                        onChange={(e) => setSubPeriodsPerWeek(e.target.value)}
                        placeholder="e.g. 2"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                        Note
                      </label>
                      <input
                        value={subNotes}
                        onChange={(e) => setSubNotes(e.target.value)}
                        placeholder="Optional note"
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowSubjectModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
                >
                  {editingSubjectId ? 'Save Changes' : 'Save Subject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Delete Subject Confirmation */}
      {pendingDeleteSubject && deleteCheck && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-md p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Delete "{pendingDeleteSubject.name}"?
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {deleteCheck.canDelete
                ? 'This subject is not on the timetable yet, so it is safe to remove.'
                : `This subject is currently placed in ${deleteCheck.linkedAssignmentsCount} timetable ${deleteCheck.linkedAssignmentsCount === 1 ? 'lesson' : 'lessons'}. Deleting it will also remove ${deleteCheck.linkedAssignmentsCount === 1 ? 'that lesson' : 'those lessons'} from class and teacher timetables.`}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingDeleteSubject(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await onDeleteSubject(pendingDeleteSubject.id, !deleteCheck.canDelete);
                    setPendingDeleteSubject(null);
                    showToast(
                      deleteCheck.canDelete
                        ? `Deleted "${pendingDeleteSubject.name}".`
                        : `Deleted "${pendingDeleteSubject.name}" and ${deleteCheck.linkedAssignmentsCount} scheduled lesson(s).`,
                      'INFO'
                    );
                  } catch (err: any) {
                    showToast(err?.message || 'Could not delete subject. Please try again.', 'ALERT');
                  }
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-sm font-medium cursor-pointer"
              >
                {deleteCheck.canDelete ? 'Delete' : 'Delete Subject & Lessons'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Add / Edit Lesson on Timetable */}
      {showAssignmentModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                {editingAssignmentId ? 'Edit JAMB Lesson' : 'Add JAMB Lesson'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAssignmentModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitAssignment} className="flex-1 overflow-y-auto p-6 space-y-5 custom-scrollbar">
              <div>
                <label className="text-sm font-medium text-slate-800 dark:text-slate-200 block mb-1.5">
                  Subject
                </label>
                <select
                  value={asgSubjectId}
                  onChange={(e) => handleSubjectSelectChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                >
                  {jambSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.isShared ? 'Combined' : 'One class'})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium text-slate-800 dark:text-slate-200 block mb-1.5">
                    Day
                  </label>
                  <select
                    value={asgDay}
                    onChange={(e) => setAsgDay(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {DAYS.map((day, idx) => (
                      <option key={day} value={idx}>
                        {day}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-sm font-medium text-slate-800 dark:text-slate-200 block mb-1.5">
                    Period
                  </label>
                  <select
                    value={asgPeriod}
                    onChange={(e) => setAsgPeriod(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <optgroup label="JAMB periods">
                      {bellPeriods
                        .filter((bp) => (config.periods.length > 0 ? config.periods : [0, 1]).includes(bp.index))
                        .map((bp) => (
                          <option key={bp.index} value={bp.index}>
                            Period {bp.index + 1} ({bp.time})
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Other periods">
                      {bellPeriods
                        .filter((bp) => !(config.periods.length > 0 ? config.periods : [0, 1]).includes(bp.index))
                        .map((bp) => (
                          <option key={bp.index} value={bp.index}>
                            Period {bp.index + 1} ({bp.time})
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAsgIsShared(false)}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    !asgIsShared
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  One class only
                </button>
                <button
                  type="button"
                  onClick={() => setAsgIsShared(true)}
                  className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    asgIsShared
                      ? 'bg-indigo-600 border-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Combined classes (same lesson)
                </button>
              </div>

              <div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                  Which classes attend?{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                    ({asgClassIds.length} picked)
                  </span>
                </div>
                <div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto">
                  {classes.map((cls) => {
                    const selected = asgClassIds.includes(cls.id);
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        onClick={() => toggleIdInList(asgClassIds, cls.id, setAsgClassIds)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                          selected
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {cls.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                  Who teaches this lesson?{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                    ({asgTeacherIds.length - asgMissingTeacherIds.length} picked)
                  </span>
                </div>
                {asgMissingTeacherIds.length > 0 && (
                  <div className="mb-2 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200">
                    <span>
                      {asgMissingTeacherIds.length} removed teacher reference{asgMissingTeacherIds.length === 1 ? ' is' : 's are'} still linked to this lesson.
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAsgTeacherIds((prev) =>
                          prev.filter((tid) => !isPlaceholderOrSystemTeacherId(tid) && teacherMap.has(tid))
                        )
                      }
                      className="font-semibold underline hover:text-amber-700 dark:hover:text-amber-100 whitespace-nowrap cursor-pointer"
                    >
                      Remove missing
                    </button>
                  </div>
                )}
                {activeTeachers.length > 8 && (
                  <div className="relative mb-2">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={asgTeacherSearch}
                      onChange={(e) => setAsgTeacherSearch(e.target.value)}
                      placeholder="Search teacher name..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {filteredAsgTeachers.length === 0 ? (
                    <span className="text-xs text-slate-500 dark:text-slate-400 col-span-full py-2">
                      {activeTeachers.length === 0 ? 'No teachers added yet.' : 'No matching teacher.'}
                    </span>
                  ) : (
                    filteredAsgTeachers.map((t) => {
                      const selected = asgTeacherIds.includes(t.id);
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => toggleIdInList(asgTeacherIds, t.id, setAsgTeacherIds)}
                          className={`px-3 py-2 rounded-lg text-xs font-medium border text-left truncate transition cursor-pointer ${
                            selected
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {t.name}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowLessonExtras((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <span>Change time, room, or add a note (optional)</span>
                  {showLessonExtras ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {showLessonExtras && (
                  <div className="space-y-3 mt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                          Length (min)
                        </label>
                        <input
                          type="number"
                          min={15}
                          max={240}
                          value={asgDuration}
                          onChange={(e) => setAsgDuration(e.target.value)}
                          placeholder="Auto"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                          Start time
                        </label>
                        <input
                          type="time"
                          value={asgStartTime}
                          onChange={(e) => setAsgStartTime(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                          End time
                        </label>
                        <input
                          type="time"
                          value={asgEndTime}
                          onChange={(e) => setAsgEndTime(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                          Room / venue
                        </label>
                        <select
                          value={asgRoomId}
                          onChange={(e) => setAsgRoomId(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="">None</option>
                          {rooms.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-xs text-slate-600 dark:text-slate-400 block mb-1">
                          Note
                        </label>
                        <input
                          value={asgNotes}
                          onChange={(e) => setAsgNotes(e.target.value)}
                          placeholder="Optional note"
                          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Plain-English Summary & Clash Check */}
              {candidateValidation && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                    candidateValidation.valid
                      ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-800/70 dark:text-emerald-200'
                      : 'bg-rose-50/80 border-rose-200 text-rose-900 dark:bg-rose-950/30 dark:border-rose-800/70 dark:text-rose-200'
                  }`}
                >
                  <div className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    <strong className="text-slate-900 dark:text-slate-100">Summary:</strong>{' '}
                    {lessonSummaryText}
                  </div>
                  <div className="font-semibold flex items-center gap-1.5 pt-1">
                    {candidateValidation.valid ? (
                      <>
                        <CheckCircle2 size={14} /> Ready to save — no clashes found.
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={14} /> Clash found — please adjust before saving:
                      </>
                    )}
                  </div>
                  {candidateValidation.errors.map((err, i) => (
                    <div key={i} className="pl-5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>• {err.message}</span>
                      {err.kind === 'CLASS_REGULAR_CLASH' && onOpenMasterSchedule && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAssignmentModal(false);
                            onOpenMasterSchedule(err.classId);
                          }}
                          className="font-semibold underline hover:text-rose-700 dark:hover:text-rose-100 cursor-pointer"
                        >
                          Open Master Schedule
                        </button>
                      )}
                    </div>
                  ))}
                  {candidateValidation.warnings.map((w, i) => (
                    <div key={`w-${i}`} className="pl-5 text-amber-800 dark:text-amber-300">
                      • {w.message}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                <div>
                  {editingAssignmentId && canEdit && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await onDeleteAssignment(editingAssignmentId);
                          setShowAssignmentModal(false);
                          showToast('Lesson removed from all linked classes.', 'INFO');
                        } catch (err: any) {
                          showToast(err?.message || 'Could not delete lesson.', 'ALERT');
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-sm font-medium cursor-pointer"
                    >
                      <Trash2 size={15} />
                      <span>Delete Lesson</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAssignmentModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!candidateValidation?.valid}
                    className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-medium cursor-pointer"
                  >
                    {editingAssignmentId ? 'Save Changes' : 'Add to Timetable'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
