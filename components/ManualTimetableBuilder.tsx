import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { AppSettings, Class, Room, Subject, Teacher, TimetableGrid } from '../types';
import { DAYS, TIMETABLE_CONFIG } from '../constants';
import { storage } from '../services/storage';
import { buildBellSchedule } from '../services/bellSchedule';
import {
  applyManualSlotPlacement,
  buildEmptyBlankTimetable,
  evaluateManualPlacement,
  PlacementEvaluationResult,
  normalizeManualGrid,
  scanManualGridSummary
} from '../services/manualPlacement';
import { getMaxTeachersPerSubjectSlot, isSubjectEligibleForClass, isTeacherQualifiedForSubject } from '../services/curriculum_eligibility';
import { extractUniqueCellTeacherIds } from '../services/clashDetection';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  FilePlus2,
  Layers,
  Lock,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  UserCheck,
  X
} from 'lucide-react';

interface ManualTimetableBuilderProps {
  initialGrid: TimetableGrid | null;
  classes: Class[];
  subjects: Subject[];
  teachers: Teacher[];
  rooms: Room[];
  selectedClassId: string;
  onSelectClassId: (classId: string) => void;
  onSaveDraft: (grid: TimetableGrid) => void;
  onPublish: (grid: TimetableGrid) => Promise<void> | void;
  isPublishing?: boolean;
  onNotify?: (message: string, type: 'SUCCESS' | 'ALERT' | 'INFO') => void;
  periodsPerDay?: number;
  settings?: AppSettings;
}

const SUBJECT_ACCENTS: Record<string, { cell: string; dot: string }> = {
  MTH: {
    cell: 'bg-gradient-to-br from-blue-50 to-indigo-50/90 dark:from-blue-950/60 dark:to-indigo-950/40 border-blue-200/90 dark:border-blue-500/35 text-blue-950 dark:text-blue-50',
    dot: 'bg-blue-500'
  },
  MATH: {
    cell: 'bg-gradient-to-br from-blue-50 to-indigo-50/90 dark:from-blue-950/60 dark:to-indigo-950/40 border-blue-200/90 dark:border-blue-500/35 text-blue-950 dark:text-blue-50',
    dot: 'bg-blue-500'
  },
  ENG: {
    cell: 'bg-gradient-to-br from-indigo-50 to-violet-50/90 dark:from-indigo-950/60 dark:to-violet-950/40 border-indigo-200/90 dark:border-indigo-500/35 text-indigo-950 dark:text-indigo-50',
    dot: 'bg-indigo-500'
  },
  ENGL: {
    cell: 'bg-gradient-to-br from-indigo-50 to-violet-50/90 dark:from-indigo-950/60 dark:to-violet-950/40 border-indigo-200/90 dark:border-indigo-500/35 text-indigo-950 dark:text-indigo-50',
    dot: 'bg-indigo-500'
  },
  PHY: {
    cell: 'bg-gradient-to-br from-emerald-50 to-teal-50/90 dark:from-emerald-950/55 dark:to-teal-950/40 border-emerald-200/90 dark:border-emerald-500/35 text-emerald-950 dark:text-emerald-50',
    dot: 'bg-emerald-500'
  },
  PHYS: {
    cell: 'bg-gradient-to-br from-emerald-50 to-teal-50/90 dark:from-emerald-950/55 dark:to-teal-950/40 border-emerald-200/90 dark:border-emerald-500/35 text-emerald-950 dark:text-emerald-50',
    dot: 'bg-emerald-500'
  },
  CHM: {
    cell: 'bg-gradient-to-br from-teal-50 to-cyan-50/90 dark:from-teal-950/55 dark:to-cyan-950/40 border-teal-200/90 dark:border-teal-500/35 text-teal-950 dark:text-teal-50',
    dot: 'bg-teal-500'
  },
  CHEM: {
    cell: 'bg-gradient-to-br from-teal-50 to-cyan-50/90 dark:from-teal-950/55 dark:to-cyan-950/40 border-teal-200/90 dark:border-teal-500/35 text-teal-950 dark:text-teal-50',
    dot: 'bg-teal-500'
  },
  BIO: {
    cell: 'bg-gradient-to-br from-green-50 to-emerald-50/90 dark:from-green-950/55 dark:to-emerald-950/40 border-green-200/90 dark:border-green-500/35 text-green-950 dark:text-green-50',
    dot: 'bg-green-500'
  },
  BIOL: {
    cell: 'bg-gradient-to-br from-green-50 to-emerald-50/90 dark:from-green-950/55 dark:to-emerald-950/40 border-green-200/90 dark:border-green-500/35 text-green-950 dark:text-green-50',
    dot: 'bg-green-500'
  },
  ACC: {
    cell: 'bg-gradient-to-br from-amber-50 to-orange-50/85 dark:from-amber-950/55 dark:to-orange-950/40 border-amber-200/90 dark:border-amber-500/35 text-amber-950 dark:text-amber-50',
    dot: 'bg-amber-500'
  },
  ACCO: {
    cell: 'bg-gradient-to-br from-amber-50 to-orange-50/85 dark:from-amber-950/55 dark:to-orange-950/40 border-amber-200/90 dark:border-amber-500/35 text-amber-950 dark:text-amber-50',
    dot: 'bg-amber-500'
  },
  ECO: {
    cell: 'bg-gradient-to-br from-rose-50 to-pink-50/85 dark:from-rose-950/55 dark:to-pink-950/40 border-rose-200/90 dark:border-rose-500/35 text-rose-950 dark:text-rose-50',
    dot: 'bg-rose-500'
  },
  ECON: {
    cell: 'bg-gradient-to-br from-rose-50 to-pink-50/85 dark:from-rose-950/55 dark:to-pink-950/40 border-rose-200/90 dark:border-rose-500/35 text-rose-950 dark:text-rose-50',
    dot: 'bg-rose-500'
  },
  LIT: {
    cell: 'bg-gradient-to-br from-sky-50 to-cyan-50/90 dark:from-sky-950/55 dark:to-cyan-950/40 border-sky-200/90 dark:border-sky-500/35 text-sky-950 dark:text-sky-50',
    dot: 'bg-sky-500'
  },
  LITE: {
    cell: 'bg-gradient-to-br from-sky-50 to-cyan-50/90 dark:from-sky-950/55 dark:to-cyan-950/40 border-sky-200/90 dark:border-sky-500/35 text-sky-950 dark:text-sky-50',
    dot: 'bg-sky-500'
  },
  GOV: {
    cell: 'bg-gradient-to-br from-purple-50 to-fuchsia-50/85 dark:from-purple-950/55 dark:to-fuchsia-950/40 border-purple-200/90 dark:border-purple-500/35 text-purple-950 dark:text-purple-50',
    dot: 'bg-purple-500'
  },
  GOVE: {
    cell: 'bg-gradient-to-br from-purple-50 to-fuchsia-50/85 dark:from-purple-950/55 dark:to-fuchsia-950/40 border-purple-200/90 dark:border-purple-500/35 text-purple-950 dark:text-purple-50',
    dot: 'bg-purple-500'
  },
  DGT: {
    cell: 'bg-gradient-to-br from-cyan-50 to-sky-50/90 dark:from-cyan-950/55 dark:to-sky-950/40 border-cyan-200/90 dark:border-cyan-500/35 text-cyan-950 dark:text-cyan-50',
    dot: 'bg-cyan-500'
  }
};

function getSubjectAccent(subjectId: string, code?: string) {
  const upperCode = (code || '').toUpperCase();
  const prefix = (subjectId || '').split('_')[0].toUpperCase();
  return (
    SUBJECT_ACCENTS[subjectId] ||
    SUBJECT_ACCENTS[upperCode] ||
    SUBJECT_ACCENTS[prefix] || {
      cell: 'bg-gradient-to-br from-slate-50 to-blue-50/60 dark:from-slate-800/90 dark:to-slate-800/70 border-slate-200/90 dark:border-slate-700 text-slate-900 dark:text-slate-100',
      dot: 'bg-blue-500'
    }
  );
}

export const ManualTimetableBuilder: React.FC<ManualTimetableBuilderProps> = React.memo(({
  initialGrid,
  classes,
  subjects,
  teachers,
  rooms,
  selectedClassId,
  onSelectClassId,
  onSaveDraft,
  onPublish,
  isPublishing = false,
  onNotify,
  periodsPerDay = TIMETABLE_CONFIG.PERIODS_PER_DAY,
  settings
}) => {
  const subjectById = useMemo(() => {
    const m = new Map<string, Subject>();
    for (const s of subjects) m.set(s.id, s);
    return m;
  }, [subjects]);

  const teacherById = useMemo(() => {
    const m = new Map<string, Teacher>();
    for (const t of teachers) m.set(t.id, t);
    return m;
  }, [teachers]);

  const roomById = useMemo(() => {
    const m = new Map<string, Room>();
    for (const r of rooms) m.set(r.id, r);
    return m;
  }, [rooms]);

  const bellSchedule = useMemo(() => buildBellSchedule(settings || storage.getSettings()), [settings]);
  const gridColumns = useMemo(
    () =>
      bellSchedule.columns.map(col => ({
        ...col,
        sub: col.label.includes('SHORT')
          ? `${bellSchedule.shortBreak.duration}m`
          : col.label.includes('LONG') || col.label.includes('LUNCH')
            ? `${bellSchedule.lunchBreak.duration}m`
            : '',
      })),
    [bellSchedule]
  );
  const [workingGrid, setWorkingGrid] = useState<TimetableGrid>(() =>
    initialGrid && Object.keys(initialGrid).length > 0
      ? normalizeManualGrid(initialGrid, classes, periodsPerDay)
      : buildEmptyBlankTimetable(classes, periodsPerDay)
  );
  const [undoStack, setUndoStack] = useState<TimetableGrid[]>([]);
  const [redoStack, setRedoStack] = useState<TimetableGrid[]>([]);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // Simple subject/teacher selection state (no confusing 4-mode brush switcher)
  const [subjectSearch, setSubjectSearch] = useState('');
  const [showAllSchoolSubjects, setShowAllSchoolSubjects] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [selectedCoTeacherId, setSelectedCoTeacherId] = useState<string>('');
  const [selectedExtraCoTeacherIds, setSelectedExtraCoTeacherIds] = useState<string[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string>('');
  const [isDoublePeriod, setIsDoublePeriod] = useState<boolean>(false);
  const [blockCriticalClashes, setBlockCriticalClashes] = useState<boolean>(true);
  const [showRoomOption, setShowRoomOption] = useState<boolean>(false);

  const [hoveredSlot, setHoveredSlot] = useState<{ day: number; period: number } | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const scheduleHoverSlot = useCallback((next: { day: number; period: number } | null) => {
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
    }
    hoverRafRef.current = requestAnimationFrame(() => {
      hoverRafRef.current = null;
      setHoveredSlot(prev => {
        if (prev === null && next === null) return prev;
        if (prev && next && prev.day === next.day && prev.period === next.period) return prev;
        return next;
      });
    });
  }, []);
  useEffect(() => {
    if (!hasUnsavedChanges && initialGrid && Object.keys(initialGrid).length > 0) {
      setWorkingGrid(normalizeManualGrid(initialGrid, classes, periodsPerDay));
    }
  }, [initialGrid, classes, periodsPerDay, hasUnsavedChanges]);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null) cancelAnimationFrame(hoverRafRef.current);
    };
  }, []);
  const [focusedSlot, setFocusedSlot] = useState<{ day: number; period: number }>({ day: 0, period: 0 });
  const [blockedAlert, setBlockedAlert] = useState<{
    day: number;
    period: number;
    subjectId: string;
    teacherId: string;
    evaluation: PlacementEvaluationResult;
  } | null>(null);

  const [showResetMenu, setShowResetMenu] = useState(false);
  const [confirmStartBlank, setConfirmStartBlank] = useState(false);
  const [bottomTab, setBottomTab] = useState<'CLASSES' | 'CONFLICTS'>('CLASSES');
  const resetMenuRef = useRef<HTMLDivElement>(null);

  const activeClass = useMemo(
    () => classes.find(c => c.id === selectedClassId) || classes[0],
    [classes, selectedClassId]
  );

  useEffect(() => {
    if (classes.length > 0 && !classes.some(c => c.id === selectedClassId)) {
      onSelectClassId(classes[0].id);
    }
  }, [classes, selectedClassId, onSelectClassId]);

  useEffect(() => {
    if (!showResetMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (resetMenuRef.current && !resetMenuRef.current.contains(e.target as Node)) {
        setShowResetMenu(false);
        setConfirmStartBlank(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showResetMenu]);

  const activeClassId = activeClass?.id || '';

  // Auto-select an eligible subject when switching classes
  useEffect(() => {
    if (!activeClass) return;
    const eligible = subjects.filter(s => isSubjectEligibleForClass(s, activeClass));
    if (
      eligible.length > 0 &&
      (!selectedSubjectId || (!showAllSchoolSubjects && !eligible.some(s => s.id === selectedSubjectId)))
    ) {
      setSelectedSubjectId(eligible[0].id);
    }
  }, [activeClass, subjects, selectedSubjectId, showAllSchoolSubjects]);

  // Auto-pick best qualified teacher (and clear co-teacher if subject is not dual-teacher IRS/CRS)
  useEffect(() => {
    if (!selectedSubjectId || selectedSubjectId === 'FREE') {
      if (selectedCoTeacherId) setSelectedCoTeacherId('');
      if (selectedExtraCoTeacherIds.length > 0) setSelectedExtraCoTeacherIds([]);
      return;
    }
    const sub = subjects.find(s => s.id === selectedSubjectId);
    if (!sub) return;
    const maxForSub = getMaxTeachersPerSubjectSlot(sub, selectedSubjectId);
    if (maxForSub < 2 && (selectedCoTeacherId || selectedExtraCoTeacherIds.length > 0)) {
      setSelectedCoTeacherId('');
      setSelectedExtraCoTeacherIds([]);
    }
    const currentTeacher = teachers.find(t => t.id === selectedTeacherId);
    if (currentTeacher && isTeacherQualifiedForSubject(currentTeacher, sub)) return;

    const qualified = teachers.filter(t => isTeacherQualifiedForSubject(t, sub));
    if (qualified.length > 0) {
      const assignedMatch = activeClass
        ? qualified.find(
            t => t.assignedClasses?.includes(activeClass.id) || t.classSubjects?.[activeClass.id]?.includes(sub.id)
          )
        : undefined;
      const primary = assignedMatch || qualified[0];
      setSelectedTeacherId(primary.id);
      if (maxForSub >= 2 && qualified.length > 1) {
        const extraMatches = qualified.filter(t => t.id !== primary.id).slice(0, maxForSub - 1);
        setSelectedCoTeacherId(extraMatches[0]?.id || '');
        setSelectedExtraCoTeacherIds(extraMatches.slice(1).map(t => t.id));
      } else {
        setSelectedCoTeacherId('');
        setSelectedExtraCoTeacherIds([]);
      }
    } else {
      setSelectedTeacherId('SYSTEM');
      setSelectedCoTeacherId('');
      setSelectedExtraCoTeacherIds([]);
    }
  }, [selectedSubjectId, activeClass, subjects, teachers, selectedTeacherId, selectedCoTeacherId, selectedExtraCoTeacherIds.length]);

  const auditSummary = useMemo(
    () => scanManualGridSummary(workingGrid, classes, subjects, teachers, rooms, periodsPerDay),
    [workingGrid, classes, subjects, teachers, rooms, periodsPerDay]
  );

  const activeClassProgress = activeClassId ? auditSummary.classProgress[activeClassId] : undefined;

  const cellIssueMap = useMemo(() => {
    const map = new Map<string, 'CRITICAL' | 'WARNING'>();
    for (const item of auditSummary.items) {
      if (item.classId !== activeClassId || item.category === 'QUOTA') continue;
      const key = `${item.day}_${item.period}`;
      const existing = map.get(key);
      if (!existing || item.severity === 'CRITICAL') {
        map.set(key, item.severity);
      }
    }
    return map;
  }, [auditSummary.items, activeClassId]);

  const commitGridChange = useCallback(
    (nextGrid: TimetableGrid, recordUndo: boolean = true) => {
      if (recordUndo) {
        setUndoStack(prev => [...prev.slice(-39), workingGrid]);
        setRedoStack([]);
      }
      setWorkingGrid(nextGrid);
      setHasUnsavedChanges(true);
      setBlockedAlert(null);
    },
    [workingGrid]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setRedoStack(prev => [...prev, workingGrid]);
    setUndoStack(prev => prev.slice(0, -1));
    setWorkingGrid(previous);
    setHasUnsavedChanges(true);
    setBlockedAlert(null);
  }, [undoStack, workingGrid]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setUndoStack(prev => [...prev, workingGrid]);
    setRedoStack(prev => prev.slice(0, -1));
    setWorkingGrid(next);
    setHasUnsavedChanges(true);
    setBlockedAlert(null);
  }, [redoStack, workingGrid]);

  const placeAtSlot = useCallback(
    (
      day: number,
      period: number,
      options?: {
        subjectId?: string;
        teacherId?: string;
        coTeacherId?: string;
        teacherIds?: string[];
        roomId?: string;
        isDouble?: boolean;
        forceOverride?: boolean;
      }
    ) => {
      if (!activeClassId) return;
      setFocusedSlot({ day, period });

      const targetSubjectId = options?.subjectId !== undefined ? options.subjectId : selectedSubjectId;
      const targetSubjectObj = subjects.find(s => s.id === targetSubjectId);
      const maxForTarget = getMaxTeachersPerSubjectSlot(targetSubjectObj, targetSubjectId);
      const allowCoTeach = maxForTarget >= 2;
      const targetTeacherId =
        options?.teacherId !== undefined
          ? options.teacherId
          : targetSubjectId && targetSubjectId !== 'FREE'
          ? selectedTeacherId
          : 'SYSTEM';
      const targetCoTeacherId =
        !allowCoTeach || !targetSubjectId || targetSubjectId === 'FREE'
          ? ''
          : options?.coTeacherId !== undefined
          ? options.coTeacherId
          : selectedCoTeacherId;
      const combinedTeacherIds =
        options?.teacherIds !== undefined
          ? options.teacherIds
          : allowCoTeach && targetSubjectId && targetSubjectId !== 'FREE'
          ? [targetTeacherId, targetCoTeacherId, ...selectedExtraCoTeacherIds]
              .filter((id, idx, arr) => Boolean(id && id !== 'SYSTEM' && arr.indexOf(id) === idx))
              .slice(0, maxForTarget)
          : undefined;
      const targetRoomId =
        options?.roomId !== undefined
          ? options.roomId
          : targetSubjectId && targetSubjectId !== 'FREE'
          ? selectedRoomId
          : '';
      const targetDouble =
        options?.isDouble !== undefined
          ? options.isDouble
          : targetSubjectId && targetSubjectId !== 'FREE'
          ? isDoublePeriod
          : false;

      if (options?.subjectId === undefined && !targetSubjectId) {
        onNotify?.('Pick a subject on the left first.', 'INFO');
        return;
      }

      const evaluation = evaluateManualPlacement({
        grid: workingGrid,
        classId: activeClassId,
        day,
        period,
        subjectId: targetSubjectId,
        teacherId: targetTeacherId,
        coTeacherId: targetCoTeacherId || undefined,
        teacherIds: combinedTeacherIds,
        roomId: targetRoomId,
        isDouble: targetDouble,
        classes,
        teachers,
        subjects,
        rooms,
        periodsPerDay
      });

      const hasHardStructureBlock = evaluation.criticalIssues.some(
        i =>
          i.code === 'RESERVED_WORSHIP' ||
          i.code === 'WORSHIP_OUTSIDE_SLOT' ||
          i.code === 'DOUBLE_PERIOD_OUT_OF_BOUNDS'
      );

      if (hasHardStructureBlock) {
        setBlockedAlert({
          day,
          period,
          subjectId: targetSubjectId,
          teacherId: targetTeacherId,
          evaluation
        });
        onNotify?.(evaluation.criticalIssues[0].message, 'ALERT');
        return;
      }

      if (blockCriticalClashes && evaluation.hasCritical && !options?.forceOverride) {
        setBlockedAlert({
          day,
          period,
          subjectId: targetSubjectId,
          teacherId: targetTeacherId,
          evaluation
        });
        onNotify?.(evaluation.criticalIssues[0].message, 'ALERT');
        return;
      }

      const nextGrid = applyManualSlotPlacement(workingGrid, {
        classId: activeClassId,
        day,
        period,
        subjectId: targetSubjectId,
        teacherId: targetTeacherId,
        coTeacherId: targetCoTeacherId || undefined,
        teacherIds: combinedTeacherIds,
        roomId: targetRoomId,
        isDouble: targetDouble,
        classes,
        periodsPerDay
      });

      commitGridChange(nextGrid);

      if (evaluation.hasCritical) {
        onNotify?.(`Placed with clash notice: ${evaluation.criticalIssues[0].title}`, 'ALERT');
      } else if (evaluation.hasWarning) {
        onNotify?.(`Note: ${evaluation.warningIssues[0].message}`, 'INFO');
      }
    },
    [
      activeClassId,
      selectedSubjectId,
      selectedTeacherId,
      selectedCoTeacherId,
      selectedRoomId,
      isDoublePeriod,
      workingGrid,
      classes,
      teachers,
      subjects,
      rooms,
      periodsPerDay,
      blockCriticalClashes,
      commitGridChange,
      onNotify
    ]
  );

  // Keyboard shortcuts: Ctrl+Z / Ctrl+Y / Delete on focused slot
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && activeClassId) {
        const cell = workingGrid?.[activeClassId]?.[focusedSlot.day]?.[focusedSlot.period];
        if (cell && cell.subjectId !== 'WORSHIP') {
          e.preventDefault();
          placeAtSlot(focusedSlot.day, focusedSlot.period, { subjectId: '' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, activeClassId, workingGrid, focusedSlot, placeAtSlot]);

  const focusedCell = workingGrid?.[activeClassId]?.[focusedSlot.day]?.[focusedSlot.period] || null;
  const isFocusedFilled = Boolean(focusedCell && focusedCell.subjectId && focusedCell.subjectId !== 'WORSHIP');

  // Evaluate whichever slot user is inspecting/hovering
  const targetEvalSlot = hoveredSlot || focusedSlot;
  const hoveredCell = workingGrid?.[activeClassId]?.[targetEvalSlot.day]?.[targetEvalSlot.period] || null;
  const isHoveringEmpty = !hoveredCell || !hoveredCell.subjectId;

  const liveEvaluation = useMemo(() => {
    if (!activeClassId) return null;

    // If user is clicking/hovering an existing filled cell (and not explicitly hovering to drop), inspect that cell;
    // If hovering/focusing an empty cell, preview placing the armed subject!
    const evalCell = hoveredSlot ? hoveredCell : focusedCell;
    const previewPlace = !evalCell || !evalCell.subjectId;

    const subId = previewPlace ? selectedSubjectId : evalCell.subjectId;
    const tId = previewPlace
      ? (selectedSubjectId === 'FREE' ? 'SYSTEM' : selectedTeacherId)
      : (evalCell.teacherId || 'SYSTEM');
    const cId = previewPlace
      ? (selectedSubjectId === 'FREE' ? '' : selectedCoTeacherId)
      : (extractUniqueCellTeacherIds(evalCell).find(id => id !== evalCell.teacherId) || '');
    const rId = previewPlace
      ? (selectedSubjectId === 'FREE' ? '' : selectedRoomId)
      : (evalCell.roomId || '');
    const dbl = previewPlace
      ? (selectedSubjectId === 'FREE' ? false : isDoublePeriod)
      : Boolean(evalCell.isDouble);

    if (!subId) return null;

    const evalMax = getMaxTeachersPerSubjectSlot(resolveSubject(subId), subId);
    const previewTeacherIds =
      previewPlace && evalMax >= 2 && subId !== 'FREE'
        ? [tId, cId, ...selectedExtraCoTeacherIds]
            .filter((id, idx, arr) => Boolean(id && id !== 'SYSTEM' && arr.indexOf(id) === idx))
            .slice(0, evalMax)
        : !previewPlace && evalCell
        ? extractUniqueCellTeacherIds(evalCell)
        : undefined;

    return evaluateManualPlacement({
      grid: workingGrid,
      classId: activeClassId,
      day: targetEvalSlot.day,
      period: targetEvalSlot.period,
      subjectId: subId,
      teacherId: tId,
      coTeacherId: cId || undefined,
      teacherIds: previewTeacherIds,
      roomId: rId,
      isDouble: dbl,
      classes,
      teachers,
      subjects,
      rooms,
      periodsPerDay
    });
  }, [
    activeClassId,
    hoveredSlot,
    hoveredCell,
    focusedCell,
    selectedSubjectId,
    selectedTeacherId,
    selectedCoTeacherId,
    selectedExtraCoTeacherIds,
    selectedRoomId,
    isDoublePeriod,
    workingGrid,
    targetEvalSlot.day,
    targetEvalSlot.period,
    classes,
    teachers,
    subjects,
    rooms,
    periodsPerDay
  ]);

  const handleCellClick = (d: number, p: number) => {
    const existing = workingGrid?.[activeClassId]?.[d]?.[p] || null;
    if (existing?.subjectId === 'WORSHIP') {
      setFocusedSlot({ day: d, period: p });
      return;
    }

    // Empty cell -> instant placement of armed subject (or Free Period)
    if (!existing || !existing.subjectId) {
      placeAtSlot(d, p);
      return;
    }

    // Filled cell -> focus it for quick inline editing/swapping teacher/clearing
    setFocusedSlot({ day: d, period: p });
    setBlockedAlert(null);
  };

  const handleStartBlank = () => {
    const blank = buildEmptyBlankTimetable(classes, periodsPerDay);
    commitGridChange(blank);
    setConfirmStartBlank(false);
    setShowResetMenu(false);
    onNotify?.('Cleared all classes (Friday Worship preserved).', 'SUCCESS');
  };

  const handleClearCurrentClass = () => {
    if (!activeClassId) return;
    const blankClass = buildEmptyBlankTimetable(
      classes.filter(c => c.id === activeClassId),
      periodsPerDay
    );
    commitGridChange({
      ...workingGrid,
      [activeClassId]: blankClass[activeClassId]
    });
    setShowResetMenu(false);
    onNotify?.(`Cleared timetable for ${activeClass?.name || activeClassId}.`, 'INFO');
  };

  const handleLoadCurrentSchedule = () => {
    if (!initialGrid || Object.keys(initialGrid).length === 0) {
      onNotify?.('No saved timetable found to restore.', 'INFO');
      return;
    }
    commitGridChange(normalizeManualGrid(initialGrid, classes, periodsPerDay));
    setShowResetMenu(false);
    onNotify?.('Restored last saved schedule.', 'SUCCESS');
  };

  const handleSave = () => {
    onSaveDraft(workingGrid);
    setHasUnsavedChanges(false);
  };

  const handlePublishClick = async () => {
    if (auditSummary.criticalCount > 0) {
      setBottomTab('CONFLICTS');
      onNotify?.(`Resolve ${auditSummary.criticalCount} critical clash(es) before publishing.`, 'ALERT');
      return;
    }
    await onPublish(workingGrid);
    setHasUnsavedChanges(false);
  };

  const handlePrevClass = () => {
    if (classes.length === 0) return;
    const idx = classes.findIndex(c => c.id === activeClassId);
    const prevIdx = idx <= 0 ? classes.length - 1 : idx - 1;
    onSelectClassId(classes[prevIdx].id);
  };

  const handleNextClass = () => {
    if (classes.length === 0) return;
    const idx = classes.findIndex(c => c.id === activeClassId);
    const nextIdx = idx >= classes.length - 1 ? 0 : idx + 1;
    onSelectClassId(classes[nextIdx].id);
  };

  const paletteSubjects = useMemo(() => {
    const progressById = new Map(
      (activeClassProgress?.subjects || []).map(item => [item.subject.id, item])
    );

    const list = showAllSchoolSubjects
      ? subjects
      : activeClass
      ? subjects.filter(s => isSubjectEligibleForClass(s, activeClass))
      : subjects;

    const q = subjectSearch.trim().toLowerCase();
    return list
      .filter(s => !q || s.name.toLowerCase().includes(q) || (s.code || '').toLowerCase().includes(q))
      .map(s => {
        const prog = progressById.get(s.id);
        const eligible = activeClass ? isSubjectEligibleForClass(s, activeClass) : true;
        return {
          subject: s,
          placed: prog?.placed || 0,
          required: prog?.required ?? (s.defaultPeriodCount || s.periodsPerWeek || 3),
          eligible
        };
      });
  }, [activeClassProgress, showAllSchoolSubjects, subjects, activeClass, subjectSearch]);

  const resolveSubject = useCallback((id: string) => subjectById.get(id), [subjectById]);

  const selectedSubjectObj = selectedSubjectId && selectedSubjectId !== 'FREE' ? resolveSubject(selectedSubjectId) : undefined;
  const completionPct = activeClassProgress
    ? Math.min(100, Math.round((activeClassProgress.placedLessons / Math.max(1, activeClassProgress.requiredLessons)) * 100))
    : 0;

  // Teacher options for currently armed subject at inspected slot
  const armedTeacherOptions = useMemo(() => {
    if (liveEvaluation?.teacherOptions?.length) return liveEvaluation.teacherOptions;
    return teachers.map(t => ({
      teacher: t,
      isQualified: selectedSubjectObj ? isTeacherQualifiedForSubject(t, selectedSubjectObj) : true,
      isAssignedToClass: true,
      status: 'FREE' as const,
      conflictingClassNames: [],
      dailyLoad: 0,
      weeklyLoad: 0,
      reason: 'Available'
    }));
  }, [liveEvaluation, teachers, selectedSubjectObj]);

  // Free qualified teachers for the focused cell (when editing an already-placed cell)
  const focusedCellEvaluation = useMemo(() => {
    if (!activeClassId || !focusedCell || !focusedCell.subjectId || focusedCell.subjectId === 'WORSHIP') return null;
    const cellIds = extractUniqueCellTeacherIds(focusedCell);
    return evaluateManualPlacement({
      grid: workingGrid,
      classId: activeClassId,
      day: focusedSlot.day,
      period: focusedSlot.period,
      subjectId: focusedCell.subjectId,
      teacherId: focusedCell.teacherId || 'SYSTEM',
      teacherIds: cellIds,
      roomId: focusedCell.roomId || '',
      isDouble: Boolean(focusedCell.isDouble),
      classes,
      teachers,
      subjects,
      rooms,
      periodsPerDay
    });
  }, [activeClassId, focusedCell, focusedSlot.day, focusedSlot.period, workingGrid, classes, teachers, subjects, rooms, periodsPerDay]);

  return (
    <div className="space-y-4">
      {/* STREAMLINED TOP STUDIO HEADER */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs overflow-visible">
        <div className="h-1 w-full rounded-t-2xl bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500" />
        <div className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          {/* Left: Class Switcher + Completion Progress */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-1 max-w-full">
              <button
                type="button"
                onClick={handlePrevClass}
                className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition cursor-pointer shrink-0"
                title="Previous class"
              >
                <ChevronLeft size={16} />
              </button>
              <select
                value={activeClassId}
                onChange={e => onSelectClassId(e.target.value)}
                className="bg-transparent px-2 sm:px-3 py-1.5 text-sm font-extrabold text-slate-900 dark:text-white outline-none cursor-pointer min-w-0 max-w-full"
              >
                {classes.map(c => {
                  const prog = auditSummary.classProgress[c.id];
                  const clashes = prog?.criticalClashCount || 0;
                  return (
                    <option key={c.id} value={c.id} className="bg-white dark:bg-slate-900">
                      {c.name} ({prog?.placedLessons || 0}/{prog?.requiredLessons || 38}
                      {clashes > 0 ? ` · ${clashes} clash` : ''})
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                onClick={handleNextClass}
                className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 transition cursor-pointer shrink-0"
                title="Next class"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {activeClassProgress && (
              <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0 w-full sm:w-auto">
                <div className="min-w-[140px] flex-1 sm:flex-initial">
                  <div className="flex items-center justify-between text-[11px] font-bold mb-1">
                    <span className="text-slate-500 dark:text-slate-400">Class Progress</span>
                    <span className="font-mono-num text-slate-900 dark:text-white">
                      {activeClassProgress.placedLessons}/{activeClassProgress.requiredLessons}
                    </span>
                  </div>
                  <div className="w-full sm:w-40 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-500 transition-all duration-300"
                      style={{ width: `${completionPct}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setBottomTab('CONFLICTS')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                    auditSummary.criticalCount > 0
                      ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {auditSummary.criticalCount > 0 ? (
                    <>
                      <AlertOctagon size={14} />
                      <span className="font-mono-num">{auditSummary.criticalCount} Clashes</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} />
                      <span>0 School Clashes</span>
                    </>
                  )}
                </button>

                {hasUnsavedChanges && (
                  <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                    Unsaved changes
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right: Clean Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 transition cursor-pointer"
                title="Undo (Ctrl+Z)"
              >
                <Undo2 size={14} />
                <span className="hidden sm:inline">Undo</span>
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 transition cursor-pointer"
                title="Redo (Ctrl+Y)"
              >
                <Redo2 size={14} />
                <span className="hidden sm:inline">Redo</span>
              </button>
            </div>

            {/* Single Grouped Reset Menu */}
            <div className="relative" ref={resetMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setShowResetMenu(prev => !prev);
                  setConfirmStartBlank(false);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <RotateCcw size={14} />
                <span>Reset</span>
                <ChevronDown size={13} className="opacity-60" />
              </button>

              {showResetMenu && (
                <div className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-60 max-w-[calc(100vw-2.5rem)] rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-1.5 z-50 space-y-1">
                  <button
                    type="button"
                    onClick={handleClearCurrentClass}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 size={14} className="text-slate-500" />
                    <span>Clear {activeClass?.name || 'Class'} Only</span>
                  </button>
                  {initialGrid && Object.keys(initialGrid).length > 0 && (
                    <button
                      type="button"
                      onClick={handleLoadCurrentSchedule}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw size={14} className="text-blue-500" />
                      <span>Restore Last Saved</span>
                    </button>
                  )}
                  <div className="border-t border-slate-100 dark:border-slate-800 my-1" />
                  {confirmStartBlank ? (
                    <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 space-y-2">
                      <div className="text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        Wipe all {classes.length} classes blank?
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={handleStartBlank}
                          className="flex-1 py-1 rounded bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-700 cursor-pointer"
                        >
                          Yes, Wipe
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmStartBlank(false)}
                          className="px-2.5 py-1 rounded bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold border border-slate-200 dark:border-slate-700 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmStartBlank(true)}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center gap-2 cursor-pointer"
                    >
                      <FilePlus2 size={14} />
                      <span>Start Blank (All Classes)</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleSave}
              className="px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            >
              <Save size={14} />
              <span>Save Draft</span>
            </button>

            <button
              type="button"
              onClick={handlePublishClick}
              disabled={isPublishing || auditSummary.criticalCount > 0}
              className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white text-xs font-bold shadow-sm shadow-emerald-600/20 disabled:opacity-45 disabled:cursor-not-allowed flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              title={
                auditSummary.criticalCount > 0
                  ? 'Resolve all critical clashes before publishing'
                  : 'Publish timetable to faculty & classes'
              }
            >
              <Send size={14} />
              <span>{isPublishing ? 'Publishing...' : 'Publish'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* MAIN TWO-PANE WORKSPACE */}
      <div className="grid grid-cols-1 xl:grid-cols-[290px_1fr] gap-4 items-start">
        {/* LEFT DOCK: STEP 1 - SUBJECTS & TEACHER */}
        <aside className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4 shadow-xs">
          {/* Active Teacher & Period Options */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                Active Brush
              </span>
              <span className="text-[11px] font-semibold text-slate-400">Click or drag to grid</span>
            </div>

            {/* Selected Subject Pill Summary */}
            <div className="p-3 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <div className="text-[10px] uppercase tracking-wider font-bold text-blue-100/90">
                {selectedSubjectId === 'FREE' ? 'Free Period' : selectedSubjectObj ? selectedSubjectObj.code || 'Subject' : 'Select Subject'}
              </div>
              <div className="text-sm font-extrabold truncate mt-0.5">
                {selectedSubjectId === 'FREE' ? 'Study / Free Period' : selectedSubjectObj?.name || 'Choose below'}
              </div>
            </div>

            {selectedSubjectId !== 'FREE' && (
              <>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                    Teacher
                  </label>
                  <select
                    value={selectedTeacherId}
                    onChange={e => setSelectedTeacherId(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    <option value="SYSTEM">Assign Teacher Later (TBD)</option>
                    <optgroup label="Qualified Teachers">
                      {armedTeacherOptions
                        .filter(o => o.isQualified)
                        .map(opt => (
                          <option key={opt.teacher.id} value={opt.teacher.id}>
                            {opt.teacher.name}
                            {opt.status === 'BUSY_CLASH'
                              ? ` (Busy: ${opt.conflictingClassNames.join(', ')})`
                              : opt.status === 'UNAVAILABLE'
                              ? ' (Unavailable)'
                              : opt.status === 'PREFERRED'
                              ? ' ★ Preferred'
                              : ` (${opt.weeklyLoad}/wk)`}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="Other Staff">
                      {armedTeacherOptions
                        .filter(o => !o.isQualified)
                        .map(opt => (
                          <option key={opt.teacher.id} value={opt.teacher.id}>
                            {opt.teacher.name} ({opt.weeklyLoad}/wk)
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>

                {(() => {
                  const maxForSelected = getMaxTeachersPerSubjectSlot(selectedSubjectObj, selectedSubjectId);
                  if (maxForSelected < 2) return null;
                  const coCount = maxForSelected - 1;
                  const coValues = Array.from({ length: coCount }, (_, idx) =>
                    idx === 0 ? selectedCoTeacherId : (selectedExtraCoTeacherIds[idx - 1] || '')
                  );
                  return (
                    <div className="space-y-2.5">
                      {coValues.map((coVal, coIdx) => {
                        const taken = new Set([
                          selectedTeacherId,
                          ...coValues.filter((_, i) => i !== coIdx)
                        ]);
                        const setCoVal = (val: string) => {
                          if (coIdx === 0) {
                            setSelectedCoTeacherId(val);
                          } else {
                            setSelectedExtraCoTeacherIds(prev => {
                              const next = [...prev];
                              next[coIdx - 1] = val;
                              return next;
                            });
                          }
                        };
                        return (
                          <div key={`manual-co-${coIdx}`}>
                            <label className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 block mb-1">
                              {coCount > 1
                                ? `Co-Teacher ${coIdx + 2} (${selectedSubjectObj?.name || 'Shared'} — Optional)`
                                : `Co-Teacher (${selectedSubjectObj?.name || 'Shared'} — Optional)`}
                            </label>
                            <select
                              value={coVal}
                              onChange={e => setCoVal(e.target.value)}
                              className="w-full bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/30"
                            >
                              <option value="">None</option>
                              <optgroup label="Qualified Co-Teachers">
                                {armedTeacherOptions
                                  .filter(o => o.isQualified && !taken.has(o.teacher.id))
                                  .map(opt => (
                                    <option key={opt.teacher.id} value={opt.teacher.id}>
                                      {opt.teacher.name}
                                      {opt.status === 'BUSY_CLASH'
                                        ? ` (Busy: ${opt.conflictingClassNames.join(', ')})`
                                        : opt.status === 'UNAVAILABLE'
                                        ? ' (Unavailable)'
                                        : ` (${opt.weeklyLoad}/wk)`}
                                    </option>
                                  ))}
                              </optgroup>
                              <optgroup label="Other Staff">
                                {armedTeacherOptions
                                  .filter(o => !o.isQualified && !taken.has(o.teacher.id))
                                  .map(opt => (
                                    <option key={opt.teacher.id} value={opt.teacher.id}>
                                      {opt.teacher.name} ({opt.weeklyLoad}/wk)
                                    </option>
                                  ))}
                              </optgroup>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIsDoublePeriod(v => !v)}
                    className={`flex-1 py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5 ${
                      isDoublePeriod
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-500 text-indigo-700 dark:text-indigo-200'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    <Layers size={13} />
                    <span>2X Double {isDoublePeriod ? 'On' : 'Off'}</span>
                  </button>

                  {rooms.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowRoomOption(v => !v)}
                      className={`py-2 px-3 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        selectedRoomId || showRoomOption
                          ? 'bg-cyan-50 dark:bg-cyan-950/50 border-cyan-300 dark:border-cyan-700 text-cyan-800 dark:text-cyan-200'
                          : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      Room
                    </button>
                  )}
                </div>

                {showRoomOption && rooms.length > 0 && (
                  <select
                    value={selectedRoomId}
                    onChange={e => setSelectedRoomId(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
                  >
                    <option value="">Default Homeroom</option>
                    {rooms.map(r => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.capacity} seats)
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}
          </div>

          {/* Subjects Deck */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Subjects ({paletteSubjects.length})
              </span>
              <button
                type="button"
                onClick={() => setShowAllSchoolSubjects(v => !v)}
                className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                {showAllSchoolSubjects ? 'Class only' : 'Show all'}
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={subjectSearch}
                onChange={e => setSubjectSearch(e.target.value)}
                placeholder="Search subject..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/30"
              />
            </div>

            <div className="max-h-[340px] overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
              {paletteSubjects.map(({ subject, placed, required, eligible }) => {
                const isSelected = selectedSubjectId === subject.id;
                const isComplete = eligible && required > 0 && placed === required;
                const isOver = required > 0 && placed > required;
                const accent = getSubjectAccent(subject.id, subject.code);
                const pct = required > 0 ? Math.min(100, Math.round((placed / required) * 100)) : 0;

                return (
                  <button
                    key={subject.id}
                    type="button"
                    draggable
                    onDragStart={e => {
                      setSelectedSubjectId(subject.id);
                      e.dataTransfer.setData('text/plain', subject.id);
                    }}
                    onClick={() => setSelectedSubjectId(subject.id)}
                    className={`w-full text-left px-3 py-2 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-transparent shadow-sm'
                        : !eligible
                        ? 'bg-rose-50/50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200'
                        : 'bg-slate-50/80 dark:bg-slate-800/60 border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${isSelected ? 'bg-white' : accent.dot}`}
                        />
                        <span className="text-xs font-bold truncate">{subject.name}</span>
                      </div>
                      <span
                        className={`text-[11px] font-bold font-mono-num shrink-0 ${
                          isSelected
                            ? 'text-white'
                            : isOver
                            ? 'text-amber-600 dark:text-amber-400'
                            : isComplete
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {placed}/{required}
                      </span>
                    </div>
                    {required > 0 && (
                      <div className={`w-full h-1 rounded-full mt-1.5 overflow-hidden ${isSelected ? 'bg-white/25' : 'bg-slate-200/80 dark:bg-slate-700'}`}>
                        <div
                          className={`h-full rounded-full transition-all ${
                            isSelected
                              ? 'bg-white'
                              : isOver
                              ? 'bg-amber-500'
                              : isComplete
                              ? 'bg-emerald-500'
                              : 'bg-blue-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </button>
                );
              })}

              {/* Quick Free Period Card */}
              <button
                type="button"
                draggable
                onDragStart={e => {
                  setSelectedSubjectId('FREE');
                  e.dataTransfer.setData('text/plain', '__FREE__');
                }}
                onClick={() => setSelectedSubjectId('FREE')}
                className={`w-full text-left px-3 py-2 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                  selectedSubjectId === 'FREE'
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-transparent'
                    : 'bg-slate-50 dark:bg-slate-800/40 border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="flex items-center gap-2 text-xs font-bold">
                  <Clock size={13} />
                  <span>Free / Study Period</span>
                </span>
                <span className="text-[10px] opacity-75">Drag / Click</span>
              </button>
            </div>
          </div>
        </aside>

        {/* RIGHT WORKSPACE: GRID + INLINE SLOT EDITOR + COMPACT AUDIT */}
        <div className="space-y-4 min-w-0">
          {/* Blocked / Instant Clash Alert Banner (Only visible when an action triggers a clash block) */}
          {blockedAlert && (
            <div className="rounded-2xl border border-rose-300 dark:border-rose-800 bg-gradient-to-r from-rose-50 to-orange-50/70 dark:from-rose-950/70 dark:to-rose-950/40 p-4 space-y-3 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                    <ShieldAlert size={18} />
                  </div>
                  <div>
                    <div className="text-sm font-extrabold text-rose-950 dark:text-rose-100">
                      Cannot Place Cleanly at {DAYS[blockedAlert.day]} P{blockedAlert.period + 1}
                    </div>
                    <p className="text-xs text-rose-800 dark:text-rose-200 mt-0.5">
                      {blockedAlert.evaluation.criticalIssues.map(i => i.message).join(' · ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBlockedAlert(null)}
                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-100 dark:hover:bg-rose-900/50 self-end sm:self-start cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              {/* 1-Click Free Teacher Fixes */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {blockedAlert.evaluation.teacherOptions
                  .filter(o => o.isQualified && (o.status === 'PREFERRED' || o.status === 'FREE'))
                  .slice(0, 4)
                  .map(opt => (
                    <button
                      key={opt.teacher.id}
                      type="button"
                      onClick={() => {
                        setSelectedTeacherId(opt.teacher.id);
                        placeAtSlot(blockedAlert.day, blockedAlert.period, {
                          subjectId: blockedAlert.subjectId,
                          teacherId: opt.teacher.id
                        });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      <UserCheck size={13} />
                      <span>Place with {opt.teacher.name} (Free)</span>
                    </button>
                  ))}

                {!blockedAlert.evaluation.criticalIssues.some(
                  i =>
                    i.code === 'RESERVED_WORSHIP' ||
                    i.code === 'WORSHIP_OUTSIDE_SLOT' ||
                    i.code === 'DOUBLE_PERIOD_OUT_OF_BOUNDS'
                ) && (
                  <button
                    type="button"
                    onClick={() =>
                      placeAtSlot(blockedAlert.day, blockedAlert.period, {
                        subjectId: blockedAlert.subjectId,
                        teacherId: blockedAlert.teacherId,
                        forceOverride: true
                      })
                    }
                    className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200 hover:bg-rose-100/60 text-xs font-bold cursor-pointer"
                  >
                    Place Anyway
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TIMETABLE GRID CARD */}
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {activeClass?.name || 'Class'} Timetable
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click an empty slot to place · Click a filled slot to swap teacher or edit · Drag & drop supported
                </p>
              </div>
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={blockCriticalClashes}
                    onChange={e => setBlockCriticalClashes(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Prevent clashes</span>
                </label>
                <div className="hidden sm:flex items-center gap-3 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" /> Clean
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-400" /> Note
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-500" /> Clash
                  </span>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    <th className="p-2.5 sticky left-0 z-20 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 w-16 text-center">
                      Day
                    </th>
                    {gridColumns.map((col, idx) => (
                      <th
                        key={idx}
                        className={`p-2 border-r border-slate-200 dark:border-slate-700 text-center last:border-r-0 ${
                          col.type === 'BREAK' ? 'min-w-[54px] w-14' : 'min-w-[92px]'
                        }`}
                      >
                        {col.type === 'PERIOD' ? (
                          <div>
                            <div className="text-xs font-bold text-slate-900 dark:text-white">{col.label}</div>
                            <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                              {col.time}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col items-center justify-center">
                            <span className="text-[9px] font-bold text-amber-700 dark:text-amber-300 leading-tight">
                              {col.label.split(' ')[0]}
                            </span>
                            <span className="text-[9px] font-mono-num text-amber-600 dark:text-amber-400">{col.sub}</span>
                          </div>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800 text-xs">
                  {DAYS.map((dayName, d) => (
                    <tr key={dayName}>
                      <td className="sticky left-0 z-10 p-2.5 font-bold bg-slate-50 dark:bg-slate-800/90 text-slate-800 dark:text-slate-100 border-r border-slate-200 dark:border-slate-700 text-center uppercase">
                        {dayName.slice(0, 3)}
                      </td>
                      {gridColumns.map((col, i) => {
                        if (col.type === 'BREAK') {
                          return (
                            <td
                              key={`brk_${d}_${i}`}
                              className="border-r border-slate-200 dark:border-slate-800 bg-amber-50/35 dark:bg-amber-950/15 text-center p-1"
                            >
                              <div className="h-16 flex items-center justify-center text-[9px] font-bold uppercase tracking-widest text-amber-700/60 dark:text-amber-300/50">
                                Break
                              </div>
                            </td>
                          );
                        }

                        const p = col.index;
                        const cell = workingGrid?.[activeClassId]?.[d]?.[p] || null;
                        const isWorship = cell?.subjectId === 'WORSHIP';
                        const isFree = cell?.subjectId === 'FREE';
                        const subObj = cell && !isWorship && !isFree ? subjectById.get(cell.subjectId) : undefined;
                        const cellTeacherIds = cell ? extractUniqueCellTeacherIds(cell) : [];
                        const teacherNamesLabel = cellTeacherIds
                          .map(tid => teacherById.get(tid)?.name.split(' ').slice(-1)[0] || tid)
                          .join(' / ');
                        const roomObj = cell?.roomId ? roomById.get(cell.roomId) : undefined;
                        const existingSeverity = cellIssueMap.get(`${d}_${p}`);
                        const previewEval =
                          (!cell || !cell.subjectId) &&
                          selectedSubjectId &&
                          hoveredSlot?.day === d &&
                          hoveredSlot?.period === p
                            ? liveEvaluation
                            : null;
                        const isFocused = focusedSlot.day === d && focusedSlot.period === p;

                        const accent = subObj
                          ? getSubjectAccent(subObj.id, subObj.code)
                          : getSubjectAccent(cell?.subjectId || '');

                        const cardStyle = isWorship
                          ? 'bg-gradient-to-br from-amber-50 to-orange-50/80 dark:from-amber-950/60 dark:to-orange-950/30 border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                          : isFree
                          ? 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          : existingSeverity === 'CRITICAL'
                          ? 'bg-rose-50 dark:bg-rose-950/60 border-rose-400 dark:border-rose-700 text-rose-950 dark:text-rose-100'
                          : existingSeverity === 'WARNING'
                          ? 'bg-amber-50/85 dark:bg-amber-950/45 border-amber-300 dark:border-amber-700 text-slate-900 dark:text-slate-100'
                          : accent.cell;

                        let previewClass = '';
                        if (previewEval && !isWorship) {
                          previewClass = previewEval.hasCritical
                            ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40'
                            : previewEval.hasWarning
                            ? 'border-amber-400 bg-amber-50/60 dark:bg-amber-950/30'
                            : 'border-emerald-500 bg-emerald-50/60 dark:bg-emerald-950/30';
                        }

                        return (
                          <td
                            key={`${d}_${p}`}
                            onMouseEnter={() => scheduleHoverSlot({ day: d, period: p })}
                            onMouseLeave={() => scheduleHoverSlot(null)}
                            onDragOver={e => {
                              e.preventDefault();
                              if (hoveredSlot?.day !== d || hoveredSlot?.period !== p) {
                                scheduleHoverSlot({ day: d, period: p });
                              }
                            }}
                            onDrop={e => {
                              e.preventDefault();
                              const payload = e.dataTransfer.getData('text/plain');
                              if (payload === '__FREE__') {
                                placeAtSlot(d, p, { subjectId: 'FREE' });
                              } else if (payload) {
                                setSelectedSubjectId(payload);
                                placeAtSlot(d, p, { subjectId: payload });
                              }
                            }}
                            onClick={() => handleCellClick(d, p)}
                            className={`p-1.5 border-r border-slate-200 dark:border-slate-800 h-20 align-top cursor-pointer transition-colors last:border-r-0 ${
                              isFocused ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
                            }`}
                          >
                            {cell && cell.subjectId ? (
                              <div
                                className={`group/cell h-full w-full rounded-xl p-2 border flex flex-col justify-between relative transition-all ${cardStyle} ${
                                  isFocused ? 'ring-2 ring-blue-500/80 ring-offset-1 dark:ring-offset-slate-900' : ''
                                }`}
                              >
                                <div className="flex items-start justify-between gap-1">
                                  <span className="font-bold text-[11px] leading-tight truncate">
                                    {isWorship ? 'Worship' : isFree ? 'FREE' : subObj?.name || cell.subjectId}
                                  </span>
                                  {isWorship ? (
                                    <Lock size={11} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                  ) : (
                                    <div className="flex items-center gap-1 shrink-0">
                                      {existingSeverity === 'CRITICAL' && (
                                        <AlertOctagon size={12} className="text-rose-600 dark:text-rose-400" />
                                      )}
                                      {cell.isDouble && (
                                        <span className="text-[9px] font-bold font-mono-num text-blue-700 dark:text-blue-300">
                                          2X
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        title="Clear slot"
                                        onClick={e => {
                                          e.stopPropagation();
                                          placeAtSlot(d, p, { subjectId: '' });
                                        }}
                                        className="opacity-100 md:opacity-0 md:group-hover/cell:opacity-100 focus:opacity-100 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/15 transition cursor-pointer"
                                      >
                                        <X size={11} />
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {!isWorship && !isFree && (
                                  <div className="text-[10px] leading-tight truncate opacity-80 font-medium">
                                    {teacherNamesLabel || 'TBD Staff'}
                                    {roomObj ? ` · ${roomObj.name}` : ''}
                                  </div>
                                )}
                                {isWorship && (
                                  <div className="text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                                    Reserved
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div
                                className={`h-full w-full rounded-xl border border-dashed flex flex-col items-center justify-center transition-all ${
                                  previewClass ||
                                  'border-slate-200 dark:border-slate-700/80 hover:border-blue-400 dark:hover:border-blue-500 text-slate-400'
                                } ${isFocused ? 'ring-2 ring-blue-500/70' : ''}`}
                              >
                                {previewEval ? (
                                  <span
                                    className={`text-[10px] font-bold px-1 text-center leading-tight ${
                                      previewEval.hasCritical
                                        ? 'text-rose-700 dark:text-rose-300'
                                        : previewEval.hasWarning
                                        ? 'text-amber-700 dark:text-amber-300'
                                        : 'text-emerald-700 dark:text-emerald-300'
                                    }`}
                                  >
                                    {previewEval.hasCritical
                                      ? 'Clash'
                                      : previewEval.hasWarning
                                      ? 'Note'
                                      : 'Place'}
                                  </span>
                                ) : (
                                  <span className="text-[11px] opacity-40">+</span>
                                )}
                              </div>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* STREAMLINED SELECTED SLOT INSPECTOR & LIVE STATUS */}
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {liveEvaluation?.hasCritical ? (
                  <ShieldAlert size={18} className="text-rose-600 dark:text-rose-400 shrink-0" />
                ) : liveEvaluation?.hasWarning ? (
                  <AlertTriangle size={18} className="text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 size={18} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <div>
                  <div className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {DAYS[targetEvalSlot.day]} Period {targetEvalSlot.period + 1}
                    {hoveredSlot && isHoveringEmpty && selectedSubjectObj
                      ? ` — Preview: ${selectedSubjectObj.name}`
                      : focusedCell && focusedCell.subjectId && focusedCell.subjectId !== 'FREE' && focusedCell.subjectId !== 'WORSHIP'
                      ? ` — ${resolveSubject(focusedCell.subjectId)?.name || focusedCell.subjectId}`
                      : focusedCell?.subjectId === 'FREE'
                      ? ' — Free Period'
                      : focusedCell?.subjectId === 'WORSHIP'
                      ? ' — Reserved School Worship'
                      : ' — Empty Slot'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {liveEvaluation && liveEvaluation.issues.length > 0
                      ? liveEvaluation.issues[0].message
                      : 'No teacher, room, or stream clashes detected for this slot.'}
                  </div>
                </div>
              </div>

              {/* Quick actions when a filled slot is focused */}
              {isFocusedFilled && !hoveredSlot && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {selectedSubjectId && selectedSubjectId !== focusedCell?.subjectId && (
                    <button
                      type="button"
                      onClick={() => placeAtSlot(focusedSlot.day, focusedSlot.period)}
                      className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Replace with {selectedSubjectId === 'FREE' ? 'Free' : selectedSubjectObj?.code || 'Selected'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => placeAtSlot(focusedSlot.day, focusedSlot.period, { subjectId: '' })}
                    className="px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:bg-rose-100 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Eraser size={13} />
                    <span>Clear Slot</span>
                  </button>
                </div>
              )}
            </div>

            {/* Secondary issue notes if more than 1 */}
            {liveEvaluation && liveEvaluation.issues.length > 1 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {liveEvaluation.issues.slice(1).map((issue, idx) => (
                  <div
                    key={idx}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium ${
                      issue.severity === 'CRITICAL'
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                        : issue.severity === 'WARNING'
                        ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                    }`}
                  >
                    <strong>{issue.title}:</strong> {issue.message}
                  </div>
                ))}
              </div>
            )}

            {/* Quick Teacher Swap / Co-Teacher Strip when inspecting a filled lesson */}
            {isFocusedFilled &&
              !hoveredSlot &&
              focusedCell &&
              focusedCell.subjectId !== 'FREE' &&
              focusedCellEvaluation && (() => {
                const focusedSubObj = resolveSubject(focusedCell.subjectId);
                const maxTeachersFocused = getMaxTeachersPerSubjectSlot(focusedSubObj, focusedCell.subjectId);
                const isDualFocused = maxTeachersFocused >= 2;
                const activeIds = extractUniqueCellTeacherIds(focusedCell);
                return (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mr-1">
                    {isDualFocused ? `Co-Teachers (${focusedSubObj?.name || 'Shared'}, up to ${maxTeachersFocused}):` : 'Assign Teacher for this slot:'}
                  </span>
                  {focusedCellEvaluation.teacherOptions
                    .filter(o => o.isQualified && o.status !== 'BUSY_CLASH' && o.status !== 'UNAVAILABLE')
                    .slice(0, 6)
                    .map(opt => {
                      const isCurrent = activeIds.includes(opt.teacher.id);
                      return (
                        <button
                          key={opt.teacher.id}
                          type="button"
                          onClick={() => {
                            if (isDualFocused) {
                              let nextIds: string[];
                              if (isCurrent) {
                                nextIds = activeIds.filter(id => id !== opt.teacher.id);
                              } else if (activeIds.length < maxTeachersFocused) {
                                nextIds = [...activeIds, opt.teacher.id];
                              } else {
                                nextIds = [...activeIds.slice(0, maxTeachersFocused - 1), opt.teacher.id];
                              }
                              placeAtSlot(focusedSlot.day, focusedSlot.period, {
                                subjectId: focusedCell.subjectId,
                                teacherId: nextIds[0] || 'SYSTEM',
                                coTeacherId: nextIds[1] || '',
                                teacherIds: nextIds.length > 0 ? nextIds : ['SYSTEM'],
                                roomId: focusedCell.roomId || '',
                                isDouble: Boolean(focusedCell.isDouble)
                              });
                            } else {
                              placeAtSlot(focusedSlot.day, focusedSlot.period, {
                                subjectId: focusedCell.subjectId,
                                teacherId: opt.teacher.id,
                                roomId: focusedCell.roomId || '',
                                isDouble: Boolean(focusedCell.isDouble)
                              });
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            isCurrent
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100'
                          }`}
                        >
                          {opt.teacher.name} ({opt.weeklyLoad}/wk)
                        </button>
                      );
                    })}
                </div>
                );
              })()}
          </div>

          {/* COMPACT BOTTOM TABS: ALL CLASSES OR SCHOOL CONFLICTS */}
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setBottomTab('CLASSES')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    bottomTab === 'CLASSES'
                      ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All Classes ({classes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBottomTab('CONFLICTS')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                    bottomTab === 'CONFLICTS'
                      ? 'bg-gradient-to-r from-rose-600 to-orange-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  School Alerts ({auditSummary.items.length})
                </button>
              </div>
              <div className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                {auditSummary.criticalCount} critical · {auditSummary.warningCount} notes
              </div>
            </div>

            {bottomTab === 'CLASSES' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                {classes.map(cls => {
                  const prog = auditSummary.classProgress[cls.id];
                  const isCurrent = cls.id === activeClassId;
                  const complete = prog && prog.placedLessons >= prog.requiredLessons && prog.criticalClashCount === 0;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => onSelectClassId(cls.id)}
                      className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                        isCurrent
                          ? 'bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-blue-950/60 dark:to-indigo-950/50 border-blue-500 text-blue-950 dark:text-blue-100'
                          : complete
                          ? 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800 text-slate-900 dark:text-slate-100 hover:bg-emerald-50'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold truncate">{cls.name}</span>
                        {prog && prog.criticalClashCount > 0 && (
                          <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 font-mono-num">
                            {prog.criticalClashCount}!
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 mt-0.5">
                        {prog?.placedLessons || 0}/{prog?.requiredLessons || 38}
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : auditSummary.items.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-semibold py-2">
                <ShieldCheck size={16} />
                <span>All classes look clean — zero critical clashes detected.</span>
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1 custom-scrollbar">
                {auditSummary.items.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectClassId(item.classId);
                      setFocusedSlot({ day: item.day, period: item.period });
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl border text-xs flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3 transition cursor-pointer ${
                      item.severity === 'CRITICAL'
                        ? 'bg-rose-50/75 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-100 hover:bg-rose-100/70'
                        : 'bg-amber-50/65 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-950 dark:text-amber-100 hover:bg-amber-100/60'
                    }`}
                  >
                    <span className="truncate min-w-0 flex-1 font-medium">{item.message}</span>
                    <span className="text-[11px] font-bold font-mono-num shrink-0">
                      Open {item.className} →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
