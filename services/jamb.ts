import { DAYS } from '../constants';
import {
  AppSettings,
  Class,
  JambAssignment,
  JambConfig,
  JambSubject,
  Teacher,
  TimetableCell,
  TimetableGrid,
} from '../types';
import { buildBellSchedule } from './bellSchedule';
import { extractUniqueCellTeacherIds, isPlaceholderOrSystemTeacherId } from './clashDetection';

export const DEFAULT_JAMB_CONFIG: JambConfig = {
  enabled: false,
  days: [0, 1, 2, 3, 4], // Editable default: Monday–Friday
  periods: [0, 1], // Editable default: Period 1 & Period 2 (2 periods per day)
  allowNonAssociatedTeacherView: false,
};

export interface JambConflictIssue {
  kind:
    | 'DISABLED'
    | 'INVALID_DAY'
    | 'INVALID_PERIOD'
    | 'MISSING_SUBJECT'
    | 'MISSING_CLASSES'
    | 'TEACHER_JAMB_CLASH'
    | 'TEACHER_REGULAR_CLASH'
    | 'CLASS_JAMB_CLASH'
    | 'CLASS_REGULAR_CLASH'
    | 'ROOM_CONTENTION';
  severity: 'ERROR' | 'WARNING';
  message: string;
  teacherId?: string;
  classId?: string;
  conflictingAssignmentId?: string;
}

export interface JambValidationResult {
  valid: boolean;
  errors: JambConflictIssue[];
  warnings: JambConflictIssue[];
}

export interface JambSubjectDeleteCheck {
  canDelete: boolean;
  linkedAssignmentsCount: number;
  linkedAssignmentIds: string[];
  message: string;
}

export interface JambTeacherVisibility {
  teachingAssignments: JambAssignment[];
  viewingAssignments: JambAssignment[];
  associatedClassIds: string[];
}

function normalizeIdList(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function resolveClassName(classId: string, classes?: Class[]): string {
  return classes?.find((c) => c.id === classId)?.name || classId;
}

function resolveTeacherName(teacherId: string, teachers?: Teacher[]): string {
  if (!Array.isArray(teachers)) return teacherId;
  return teachers.find((t) => t.id === teacherId)?.name || 'Removed teacher';
}

function resolveJambSubjectName(subjectId: string, jambSubjects?: JambSubject[]): string {
  return jambSubjects?.find((s) => s.id === subjectId)?.name || subjectId;
}

function addMinutesToTimeString(timeStr: string, minutesToAdd: number): string | undefined {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(timeStr.trim());
  if (!m) return undefined;
  const total = Number(m[1]) * 60 + Number(m[2]) + minutesToAdd;
  const wrapped = ((total % 1440) + 1440) % 1440;
  const hh = String(Math.floor(wrapped / 60)).padStart(2, '0');
  const mm = String(wrapped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function normalizeJambConfig(raw: any): JambConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_JAMB_CONFIG, days: [], periods: [] };
  }
  const days: number[] = Array.isArray(raw.days)
    ? Array.from(
        new Set<number>(
          raw.days
            .map((d: any) => Number(d))
            .filter((d: number) => Number.isInteger(d) && d >= 0 && d < DAYS.length)
        )
      ).sort((a: number, b: number) => a - b)
    : [];
  const periods: number[] = Array.isArray(raw.periods)
    ? Array.from(
        new Set<number>(
          raw.periods
            .map((p: any) => Number(p))
            .filter((p: number) => Number.isInteger(p) && p >= 0 && p < 16)
        )
      ).sort((a: number, b: number) => a - b)
    : [];

  const startTime =
    typeof raw.startTime === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(raw.startTime.trim())
      ? raw.startTime.trim()
      : undefined;
  const parsedDuration = Number(raw.periodDuration);
  const periodDuration =
    Number.isFinite(parsedDuration) && parsedDuration >= 15 && parsedDuration <= 180
      ? Math.round(parsedDuration)
      : undefined;

  return {
    enabled: Boolean(raw.enabled),
    days,
    periods,
    ...(startTime ? { startTime } : {}),
    ...(periodDuration ? { periodDuration } : {}),
    allowNonAssociatedTeacherView: Boolean(raw.allowNonAssociatedTeacherView),
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw.updatedBy === 'string' && raw.updatedBy ? { updatedBy: raw.updatedBy } : {}),
  };
}

export function normalizeJambSubject(raw: any): JambSubject | null {
  if (!raw || typeof raw !== 'object' || !raw.id || typeof raw.name !== 'string' || !raw.name.trim()) {
    return null;
  }
  const now = Date.now();
  const parsedPeriods = Number(raw.defaultPeriodsPerWeek);
  return {
    id: String(raw.id).trim(),
    name: raw.name.trim(),
    ...(typeof raw.code === 'string' && raw.code.trim() ? { code: raw.code.trim().toUpperCase() } : {}),
    isShared: Boolean(raw.isShared),
    participatingClassIds: normalizeIdList(raw.participatingClassIds),
    assignedTeacherIds: normalizeIdList(raw.assignedTeacherIds),
    ...(Number.isFinite(parsedPeriods) && parsedPeriods > 0 ? { defaultPeriodsPerWeek: Math.round(parsedPeriods) } : {}),
    ...(typeof raw.color === 'string' && raw.color.trim() ? { color: raw.color.trim() } : {}),
    ...(typeof raw.notes === 'string' ? { notes: raw.notes.trim() } : {}),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  };
}

export function normalizeJambAssignment(raw: any): JambAssignment | null {
  if (!raw || typeof raw !== 'object' || !raw.id || !raw.jambSubjectId) {
    return null;
  }
  const day = Number(raw.day);
  const period = Number(raw.period);
  if (!Number.isInteger(day) || day < 0 || day >= DAYS.length) return null;
  if (!Number.isInteger(period) || period < 0 || period >= 16) return null;
  const classIds = normalizeIdList(raw.classIds);
  const teacherIds = normalizeIdList(raw.teacherIds);
  const now = Date.now();
  const parsedDuration = Number(raw.durationMinutes);
  return {
    id: String(raw.id).trim(),
    jambSubjectId: String(raw.jambSubjectId).trim(),
    isShared: Boolean(raw.isShared) && classIds.length > 1 ? true : Boolean(raw.isShared),
    classIds,
    teacherIds,
    day,
    period,
    ...(Number.isFinite(parsedDuration) && parsedDuration >= 15 && parsedDuration <= 240
      ? { durationMinutes: Math.round(parsedDuration) }
      : {}),
    ...(typeof raw.startTimeLabel === 'string' && raw.startTimeLabel.trim()
      ? { startTimeLabel: raw.startTimeLabel.trim() }
      : {}),
    ...(typeof raw.endTimeLabel === 'string' && raw.endTimeLabel.trim()
      ? { endTimeLabel: raw.endTimeLabel.trim() }
      : {}),
    ...(typeof raw.roomId === 'string' && raw.roomId.trim() ? { roomId: raw.roomId.trim() } : {}),
    ...(typeof raw.notes === 'string' ? { notes: raw.notes.trim() } : {}),
    createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    ...(typeof raw.createdBy === 'string' && raw.createdBy ? { createdBy: raw.createdBy } : {}),
  };
}

export function formatJambPeriodTimeLabel(
  period: number,
  config?: JambConfig | null,
  settings?: Partial<AppSettings>,
  assignment?: Pick<JambAssignment, 'startTimeLabel' | 'endTimeLabel' | 'durationMinutes'>
): string {
  if (assignment?.startTimeLabel && assignment?.endTimeLabel) {
    return `${assignment.startTimeLabel} – ${assignment.endTimeLabel}`;
  }
  if (assignment?.startTimeLabel && assignment?.durationMinutes) {
    const end = addMinutesToTimeString(assignment.startTimeLabel, assignment.durationMinutes);
    return end ? `${assignment.startTimeLabel} – ${end}` : assignment.startTimeLabel;
  }
  if (config?.startTime && config?.periodDuration) {
    const duration = assignment?.durationMinutes || config.periodDuration;
    const offsetMinutes = period * config.periodDuration;
    const start = addMinutesToTimeString(config.startTime, offsetMinutes);
    const end = start ? addMinutesToTimeString(start, duration) : undefined;
    if (start && end) return `${start} – ${end}`;
  }
  const bellPeriods = buildBellSchedule(settings).periods;
  const bell = bellPeriods[period];
  if (bell) {
    if (assignment?.durationMinutes) {
      const bellStart = `${String(bell.startHour24).padStart(2, '0')}:${String(bell.startMinute).padStart(2, '0')}`;
      const customEnd = addMinutesToTimeString(bellStart, assignment.durationMinutes);
      if (customEnd) return `${bellStart} – ${customEnd}`;
    }
    return bell.time;
  }
  return `P${period + 1}`;
}

export function checkJambSubjectDeletion(
  subjectId: string,
  assignments: JambAssignment[]
): JambSubjectDeleteCheck {
  const linked = (assignments || []).filter((a) => a && a.jambSubjectId === subjectId);
  if (linked.length === 0) {
    return {
      canDelete: true,
      linkedAssignmentsCount: 0,
      linkedAssignmentIds: [],
      message: 'Safe to delete — no scheduled JAMB lessons reference this subject.',
    };
  }
  return {
    canDelete: false,
    linkedAssignmentsCount: linked.length,
    linkedAssignmentIds: linked.map((a) => a.id),
    message: `This JAMB subject is currently used in ${linked.length} scheduled lesson${linked.length === 1 ? '' : 's'}. Remove those lessons or confirm cascade deletion.`,
  };
}

/**
 * Validates a candidate JAMB assignment against:
 * - Master JAMB enabled toggle & configured days/periods
 * - Existing JAMB assignments (treating shared assignments as 1 unit; permitting simultaneous parallel lessons)
 * - Existing regular TimetableGrid (prevents double-booking teachers or classes against live regular classes)
 */
export function validateJambAssignment(params: {
  candidate: Omit<JambAssignment, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
  config: JambConfig;
  jambSubjects: JambSubject[];
  existingAssignments: JambAssignment[];
  regularGrid?: TimetableGrid | null;
  classes?: Class[];
  teachers?: Teacher[];
}): JambValidationResult {
  const {
    candidate,
    config,
    jambSubjects,
    existingAssignments,
    regularGrid,
    classes,
    teachers,
  } = params;

  const errors: JambConflictIssue[] = [];
  const warnings: JambConflictIssue[] = [];

  if (!config?.enabled) {
    errors.push({
      kind: 'DISABLED',
      severity: 'ERROR',
      message: 'JAMB scheduling is currently disabled. Enable it in JAMB Settings before scheduling lessons.',
    });
  }

  const subject = jambSubjects.find((s) => s.id === candidate.jambSubjectId);
  if (!subject) {
    errors.push({
      kind: 'MISSING_SUBJECT',
      severity: 'ERROR',
      message: 'Selected JAMB subject does not exist.',
    });
  }

  const classIds = normalizeIdList(candidate.classIds);
  const teacherIds = normalizeIdList(candidate.teacherIds);
  const knownTeacherIds = Array.isArray(teachers)
    ? new Set(teachers.filter((t) => t && t.id).map((t) => t.id))
    : null;

  if (classIds.length === 0) {
    errors.push({
      kind: 'MISSING_CLASSES',
      severity: 'ERROR',
      message: 'Select at least one participating class for this JAMB lesson.',
    });
  }

  if (config.days.length > 0 && !config.days.includes(candidate.day)) {
    errors.push({
      kind: 'INVALID_DAY',
      severity: 'ERROR',
      message: `${DAYS[candidate.day] || `Day ${candidate.day + 1}`} is not configured as an active JAMB day.`,
    });
  }

  if (config.periods.length > 0 && !config.periods.includes(candidate.period)) {
    errors.push({
      kind: 'INVALID_PERIOD',
      severity: 'ERROR',
      message: `Period P${candidate.period + 1} is not configured as an active JAMB period.`,
    });
  }

  const dayLabel = DAYS[candidate.day] || `Day ${candidate.day + 1}`;
  const periodLabel = `P${candidate.period + 1}`;

  // 1. Check against other JAMB assignments at the same (day, period)
  for (const other of existingAssignments || []) {
    if (!other || (candidate.id && other.id === candidate.id)) continue;
    if (other.day !== candidate.day || other.period !== candidate.period) continue;

    const otherSubName = resolveJambSubjectName(other.jambSubjectId, jambSubjects);

    // Genuine teacher clash: same existing teacher in two DIFFERENT assignments at the same time
    for (const tid of teacherIds) {
      if (knownTeacherIds && !knownTeacherIds.has(tid)) continue;
      if (other.teacherIds.includes(tid)) {
        errors.push({
          kind: 'TEACHER_JAMB_CLASH',
          severity: 'ERROR',
          teacherId: tid,
          conflictingAssignmentId: other.id,
          message: `Teacher ${resolveTeacherName(tid, teachers)} is already teaching ${otherSubName} (${other.classIds.map((id) => resolveClassName(id, classes)).join(' + ')}) on ${dayLabel} ${periodLabel}.`,
        });
      }
    }

    // Genuine class clash: same class in two DIFFERENT assignments at the same time
    for (const cid of classIds) {
      if (other.classIds.includes(cid)) {
        errors.push({
          kind: 'CLASS_JAMB_CLASH',
          severity: 'ERROR',
          classId: cid,
          conflictingAssignmentId: other.id,
          message: `Class ${resolveClassName(cid, classes)} already has ${otherSubName} scheduled on ${dayLabel} ${periodLabel}.`,
        });
      }
    }

    // Room contention warning (non-blocking if shared or admin decides)
    if (candidate.roomId && other.roomId && candidate.roomId === other.roomId) {
      warnings.push({
        kind: 'ROOM_CONTENTION',
        severity: 'WARNING',
        conflictingAssignmentId: other.id,
        message: `Venue "${candidate.roomId}" is also assigned to ${otherSubName} on ${dayLabel} ${periodLabel}.`,
      });
    }
  }

  // 2. Check against active regular TimetableGrid (skip cells belonging to this exact JAMB assignment)
  if (regularGrid && typeof regularGrid === 'object') {
    for (const cid of Object.keys(regularGrid)) {
      if (cid === '_revisionId') continue;
      const cell = regularGrid[cid]?.[candidate.day]?.[candidate.period];
      if (!cell || typeof cell !== 'object') continue;
      const sid = typeof cell.subjectId === 'string' ? cell.subjectId.trim() : '';
      if (!sid || sid === 'FREE' || sid === 'WORSHIP') continue;
      if (cell.isJamb) continue;
      if (candidate.id && cell.jambAssignmentId === candidate.id) continue;

      const className = resolveClassName(cid, classes);
      const cellTeachers = extractUniqueCellTeacherIds(cell);

      // Class busy with regular lesson at the same slot
      if (classIds.includes(cid)) {
        errors.push({
          kind: 'CLASS_REGULAR_CLASH',
          severity: 'ERROR',
          classId: cid,
          message: `Class ${className} already has a lesson (${cell.subjectId}) in the Master Schedule on ${dayLabel} ${periodLabel}.`,
        });
      }

      // Teacher busy with regular lesson at the same slot
      for (const tid of teacherIds) {
        if (knownTeacherIds && !knownTeacherIds.has(tid)) continue;
        if (cellTeachers.includes(tid)) {
          errors.push({
            kind: 'TEACHER_REGULAR_CLASH',
            severity: 'ERROR',
            teacherId: tid,
            classId: cid,
            message: `Teacher ${resolveTeacherName(tid, teachers)} is already scheduled to teach ${cell.subjectId} in ${className} (Master Schedule) on ${dayLabel} ${periodLabel}.`,
          });
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Builds a TimetableCell representing one occurrence of a JAMB assignment for a class.
 * Shared assignments preserve the exact same `jambAssignmentId` across all participating classes.
 */
export function buildJambTimetableCell(params: {
  assignment: JambAssignment;
  classId: string;
  jambSubjects: JambSubject[];
  classes?: Class[];
  config?: JambConfig | null;
  settings?: Partial<AppSettings>;
  isViewOnly?: boolean;
}): TimetableCell {
  const { assignment, classId, jambSubjects, classes, config, settings, isViewOnly = false } = params;
  const subject = jambSubjects.find((s) => s.id === assignment.jambSubjectId);
  const subjectName = subject?.name || assignment.jambSubjectId;
  const sharedClassNames = assignment.classIds.map((cid) => resolveClassName(cid, classes));
  const isShared = assignment.isShared && assignment.classIds.length > 1;
  const timeLabel = formatJambPeriodTimeLabel(assignment.period, config, settings, assignment);

  return {
    subjectId: subject?.code || assignment.jambSubjectId,
    teacherId: assignment.teacherIds[0] || 'SYSTEM',
    teacherIds: assignment.teacherIds.length > 0 ? [...assignment.teacherIds] : undefined,
    roomId: assignment.roomId,
    classId,
    _realClassId: classId,
    _displaySubject: subjectName,
    ...(isShared ? { _displayClass: sharedClassNames.join(' + ') } : {}),
    isJamb: true,
    isJambShared: isShared,
    jambAssignmentId: assignment.id,
    jambSubjectId: assignment.jambSubjectId,
    isViewOnly,
    ...(isShared ? { sharedClassIds: [...assignment.classIds], sharedClassNames } : {}),
    ...(assignment.durationMinutes ? { jambDurationMinutes: assignment.durationMinutes } : {}),
    jambTimeLabel: timeLabel,
    ...(assignment.notes ? { note: assignment.notes } : {}),
  };
}

/**
 * Returns a NEW TimetableGrid copy with enabled JAMB assignments projected onto participating classes.
 * Never mutates the underlying regular TimetableGrid or ota_timetable_v2.
 */
export function projectJambOntoClassGrid(params: {
  baseGrid: TimetableGrid | null | undefined;
  config: JambConfig | null | undefined;
  jambSubjects: JambSubject[];
  assignments: JambAssignment[];
  classes?: Class[];
  settings?: Partial<AppSettings>;
  markViewOnlyForTeacherId?: string;
  includeOnlyClassIds?: string[];
}): TimetableGrid {
  const {
    baseGrid,
    config,
    jambSubjects,
    assignments,
    classes,
    settings,
    markViewOnlyForTeacherId,
    includeOnlyClassIds,
  } = params;

  const result: TimetableGrid = {};
  if (baseGrid && typeof baseGrid === 'object') {
    for (const cId of Object.keys(baseGrid)) {
      if (cId === '_revisionId') continue;
      result[cId] = {};
      const daysObj = baseGrid[cId];
      if (!daysObj || typeof daysObj !== 'object') continue;
      for (const dKey of Object.keys(daysObj)) {
        const d = Number(dKey);
        result[cId][d] = { ...(daysObj[d] || {}) };
      }
    }
  }

  if (!config?.enabled || !Array.isArray(assignments) || assignments.length === 0) {
    return result;
  }

  const classFilter = includeOnlyClassIds ? new Set(includeOnlyClassIds) : null;

  for (const assignment of assignments) {
    if (!assignment || !assignment.classIds?.length) continue;
    const isTeachingThis = markViewOnlyForTeacherId
      ? assignment.teacherIds.includes(markViewOnlyForTeacherId)
      : true;

    for (const classId of assignment.classIds) {
      if (classFilter && !classFilter.has(classId)) continue;
      if (!result[classId]) result[classId] = {};
      if (!result[classId][assignment.day]) result[classId][assignment.day] = {};

      const jambCell = buildJambTimetableCell({
        assignment,
        classId,
        jambSubjects,
        classes,
        config,
        settings,
        isViewOnly: Boolean(markViewOnlyForTeacherId && !isTeachingThis),
      });

      result[classId][assignment.day][assignment.period] = jambCell;
    }
  }

  return result;
}

/**
 * Determines which classes a teacher is genuinely associated with:
 * - Explicitly listed in teacher.assignedClasses
 * - Keys in teacher.classSubjects
 * - Classes where the teacher actually teaches a lesson in the regular TimetableGrid
 */
export function getTeacherAssociatedClassIds(
  teacher: Pick<Teacher, 'id' | 'assignedClasses' | 'classSubjects'> | null | undefined,
  regularGrid?: TimetableGrid | null
): string[] {
  if (!teacher || !teacher.id) return [];
  const associated = new Set<string>();

  if (Array.isArray(teacher.assignedClasses)) {
    for (const cid of teacher.assignedClasses) {
      if (typeof cid === 'string' && cid.trim()) associated.add(cid.trim());
    }
  }
  if (teacher.classSubjects && typeof teacher.classSubjects === 'object') {
    for (const cid of Object.keys(teacher.classSubjects)) {
      const subs = teacher.classSubjects[cid];
      if (cid && Array.isArray(subs) && subs.length > 0) {
        associated.add(cid.trim());
      }
    }
  }
  if (regularGrid && typeof regularGrid === 'object') {
    for (const cid of Object.keys(regularGrid)) {
      if (cid === '_revisionId') continue;
      const daysObj = regularGrid[cid];
      if (!daysObj || typeof daysObj !== 'object') continue;
      let found = false;
      for (const dKey of Object.keys(daysObj)) {
        const periodsObj = daysObj[dKey];
        if (!periodsObj || typeof periodsObj !== 'object') continue;
        for (const pKey of Object.keys(periodsObj)) {
          const cell = periodsObj[pKey];
          if (!cell || !cell.subjectId || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
          const tids = extractUniqueCellTeacherIds(cell);
          if (tids.includes(teacher.id)) {
            associated.add(cid);
            found = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }

  return Array.from(associated);
}

/**
 * Separates JAMB lessons into:
 * - teachingAssignments: lessons where the teacher is explicitly assigned to teach
 * - viewingAssignments: read-only visibility for teachers associated with participating classes
 *   (or all teachers only if admin explicitly enabled allowNonAssociatedTeacherView)
 */
export function getJambVisibilityForTeacher(params: {
  teacher: Pick<Teacher, 'id' | 'assignedClasses' | 'classSubjects'> | null | undefined;
  config: JambConfig | null | undefined;
  assignments: JambAssignment[];
  regularGrid?: TimetableGrid | null;
}): JambTeacherVisibility {
  const { teacher, config, assignments, regularGrid } = params;
  if (!teacher || !teacher.id || !config?.enabled || !Array.isArray(assignments)) {
    return {
      teachingAssignments: [],
      viewingAssignments: [],
      associatedClassIds: [],
    };
  }

  const associatedClassIds = getTeacherAssociatedClassIds(teacher, regularGrid);
  const associatedSet = new Set(associatedClassIds);
  const allowAll = Boolean(config.allowNonAssociatedTeacherView);

  const teachingAssignments: JambAssignment[] = [];
  const viewingAssignments: JambAssignment[] = [];

  for (const a of assignments) {
    if (!a) continue;
    if (a.teacherIds.includes(teacher.id)) {
      teachingAssignments.push(a);
    } else if (allowAll || a.classIds.some((cid) => associatedSet.has(cid))) {
      viewingAssignments.push(a);
    }
  }

  const sortBySlot = (x: JambAssignment, y: JambAssignment) => {
    if (x.day !== y.day) return x.day - y.day;
    return x.period - y.period;
  };

  return {
    teachingAssignments: teachingAssignments.sort(sortBySlot),
    viewingAssignments: viewingAssignments.sort(sortBySlot),
    associatedClassIds,
  };
}

/**
 * Filters JAMB assignments server-side for a specific teacher so non-associated teachers
 * never receive unauthorized JAMB data unless allowNonAssociatedTeacherView is enabled.
 */
export function filterJambAssignmentsForTeacher(params: {
  teacher: Pick<Teacher, 'id' | 'assignedClasses' | 'classSubjects'> | null | undefined;
  config: JambConfig | null | undefined;
  assignments: JambAssignment[];
  regularGrid?: TimetableGrid | null;
}): JambAssignment[] {
  const vis = getJambVisibilityForTeacher(params);
  const seen = new Set<string>();
  const combined: JambAssignment[] = [];
  for (const a of [...vis.teachingAssignments, ...vis.viewingAssignments]) {
    if (!seen.has(a.id)) {
      seen.add(a.id);
      combined.push(a);
    }
  }
  return combined;
}

/**
 * Returns the deduplicated list of existing JAMB subject IDs currently selected by a teacher
 * (combining JambSubject.assignedTeacherIds and optional teacher.jambSubjectIds).
 */
export function getTeacherSelectedJambSubjectIds(
  teacher: Pick<Teacher, 'id' | 'jambSubjectIds'> | null | undefined,
  jambSubjects: JambSubject[]
): string[] {
  if (!teacher?.id) return [];
  const validIds = new Set(jambSubjects.map((s) => s.id));
  const selected = new Set<string>();
  for (const sub of jambSubjects) {
    if (Array.isArray(sub.assignedTeacherIds) && sub.assignedTeacherIds.includes(teacher.id)) {
      selected.add(sub.id);
    }
  }
  if (Array.isArray(teacher.jambSubjectIds)) {
    for (const rawId of teacher.jambSubjectIds) {
      if (typeof rawId === 'string' && validIds.has(rawId.trim())) {
        selected.add(rawId.trim());
      }
    }
  }
  return Array.from(selected);
}

/**
 * Updates JAMB subject teacher memberships for a single teacher without enforcing any
 * arbitrary maximum teacher limit and without modifying unrelated JAMB subjects.
 */
export function syncTeacherJambSubjectMembership(params: {
  teacherId: string;
  selectedSubjectIds: string[];
  jambSubjects: JambSubject[];
  now?: number;
}): {
  updatedSubjects: JambSubject[];
  selectedIds: string[];
  invalidIds: string[];
  changedCount: number;
} {
  const { teacherId, selectedSubjectIds, jambSubjects, now = Date.now() } = params;
  const cleanTeacherId = teacherId.trim();
  const validSubjectIds = new Set(jambSubjects.map((s) => s.id));
  const selectedSet = new Set<string>();
  const invalidIds: string[] = [];

  for (const raw of selectedSubjectIds) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (!clean) continue;
    if (!validSubjectIds.has(clean)) {
      if (!invalidIds.includes(clean)) invalidIds.push(clean);
      continue;
    }
    selectedSet.add(clean);
  }

  let changedCount = 0;
  const updatedSubjects = jambSubjects.map((sub) => {
    const currentIds = normalizeIdList(sub.assignedTeacherIds);
    const hasTeacher = currentIds.includes(cleanTeacherId);
    const shouldHaveTeacher = selectedSet.has(sub.id);
    if (hasTeacher === shouldHaveTeacher) {
      return sub;
    }
    changedCount += 1;
    const nextIds = shouldHaveTeacher
      ? [...currentIds, cleanTeacherId]
      : currentIds.filter((id) => id !== cleanTeacherId);
    return {
      ...sub,
      assignedTeacherIds: nextIds,
      updatedAt: now,
    };
  });

  return {
    updatedSubjects,
    selectedIds: Array.from(selectedSet),
    invalidIds,
    changedCount,
  };
}

export interface JambAssignmentSyncConflict {
  assignmentId: string;
  jambSubjectId: string;
  day: number;
  period: number;
  reason: string;
}

/**
 * Syncs a single teacher's selected/deselected JAMB subjects into existing JambAssignment
 * records. Never enforces any arbitrary maximum teacher cap, never blocks on master
 * `enabled: false` (so assignments are ready once enabled), and skips any lesson where
 * adding the teacher would cause a genuine teacher time clash.
 */
export function syncTeacherAssignmentsForSelection(params: {
  teacherId: string;
  addForSubjectIds: string[];
  removeForSubjectIds: string[];
  assignments: JambAssignment[];
  jambSubjects: JambSubject[];
  config: JambConfig;
  regularGrid?: TimetableGrid | null;
  classes?: Class[];
  teachers?: Teacher[];
  now?: number;
}): {
  updatedAssignments: JambAssignment[];
  changedCount: number;
  addedCount: number;
  removedCount: number;
  skippedConflicts: JambAssignmentSyncConflict[];
} {
  const {
    teacherId,
    addForSubjectIds,
    removeForSubjectIds,
    assignments,
    jambSubjects,
    config,
    regularGrid,
    classes,
    teachers,
    now = Date.now(),
  } = params;

  const cleanTeacherId = teacherId.trim();
  const addSet = new Set(addForSubjectIds.filter(Boolean));
  const removeSet = new Set(removeForSubjectIds.filter(Boolean));
  const updatedAssignments = assignments.map((a) => ({
    ...a,
    classIds: [...(a.classIds || [])],
    teacherIds: normalizeIdList(a.teacherIds),
  }));

  const skippedConflicts: JambAssignmentSyncConflict[] = [];
  let changedCount = 0;
  let addedCount = 0;
  let removedCount = 0;

  // First process removals so a slot freed by unpicking one JAMB subject is immediately available
  for (let i = 0; i < updatedAssignments.length; i++) {
    const a = updatedAssignments[i];
    if (removeSet.has(a.jambSubjectId) && a.teacherIds.includes(cleanTeacherId)) {
      updatedAssignments[i] = {
        ...a,
        teacherIds: a.teacherIds.filter((id) => id !== cleanTeacherId),
        updatedAt: now,
      };
      changedCount += 1;
      removedCount += 1;
    }
  }

  // Then process additions against the updated assignments + regular grid
  const clashCheckConfig: JambConfig = {
    ...config,
    enabled: true,
    days: [],
    periods: [],
  };

  for (let i = 0; i < updatedAssignments.length; i++) {
    const a = updatedAssignments[i];
    if (!addSet.has(a.jambSubjectId) || a.teacherIds.includes(cleanTeacherId)) continue;

    const validation = validateJambAssignment({
      candidate: {
        id: a.id,
        jambSubjectId: a.jambSubjectId,
        isShared: a.isShared,
        classIds: a.classIds,
        teacherIds: [cleanTeacherId],
        day: a.day,
        period: a.period,
        roomId: a.roomId,
      },
      config: clashCheckConfig,
      jambSubjects,
      existingAssignments: updatedAssignments,
      regularGrid,
      classes,
      teachers,
    });

    const teacherClash = validation.errors.find(
      (err) => err.kind === 'TEACHER_JAMB_CLASH' || err.kind === 'TEACHER_REGULAR_CLASH'
    );
    if (teacherClash) {
      skippedConflicts.push({
        assignmentId: a.id,
        jambSubjectId: a.jambSubjectId,
        day: a.day,
        period: a.period,
        reason: teacherClash.message,
      });
      continue;
    }

    updatedAssignments[i] = {
      ...a,
      teacherIds: [...a.teacherIds, cleanTeacherId],
      updatedAt: now,
    };
    changedCount += 1;
    addedCount += 1;
  }

  return {
    updatedAssignments,
    changedCount,
    addedCount,
    removedCount,
    skippedConflicts,
  };
}

/**
 * Propagates admin edits to a single JAMB subject's assignedTeacherIds (added/removed delta)
 * onto existing scheduled lessons for that subject without overwriting manual per-lesson
 * assignments of unrelated teachers and while enforcing genuine teacher clash protection.
 */
export function syncJambSubjectTeacherDeltaToAssignments(params: {
  jambSubjectId: string;
  addedTeacherIds: string[];
  removedTeacherIds: string[];
  assignments: JambAssignment[];
  jambSubjects: JambSubject[];
  config: JambConfig;
  regularGrid?: TimetableGrid | null;
  classes?: Class[];
  teachers?: Teacher[];
  now?: number;
}): {
  updatedAssignments: JambAssignment[];
  changedCount: number;
  skippedConflicts: JambAssignmentSyncConflict[];
} {
  const {
    jambSubjectId,
    addedTeacherIds,
    removedTeacherIds,
    assignments,
    jambSubjects,
    config,
    regularGrid,
    classes,
    teachers,
    now = Date.now(),
  } = params;

  let current = assignments;
  let totalChanged = 0;
  const allConflicts: JambAssignmentSyncConflict[] = [];

  for (const tid of normalizeIdList(removedTeacherIds)) {
    const res = syncTeacherAssignmentsForSelection({
      teacherId: tid,
      addForSubjectIds: [],
      removeForSubjectIds: [jambSubjectId],
      assignments: current,
      jambSubjects,
      config,
      regularGrid,
      classes,
      teachers,
      now,
    });
    current = res.updatedAssignments;
    totalChanged += res.changedCount;
  }

  for (const tid of normalizeIdList(addedTeacherIds)) {
    const res = syncTeacherAssignmentsForSelection({
      teacherId: tid,
      addForSubjectIds: [jambSubjectId],
      removeForSubjectIds: [],
      assignments: current,
      jambSubjects,
      config,
      regularGrid,
      classes,
      teachers,
      now,
    });
    current = res.updatedAssignments;
    totalChanged += res.changedCount;
    allConflicts.push(...res.skippedConflicts);
  }

  return {
    updatedAssignments: current,
    changedCount: totalChanged,
    skippedConflicts: allConflicts,
  };
}

/**
 * Finds non-system teacher IDs referenced by JAMB subjects or assignments that
 * no longer exist in the current teachers list.
 */
export function getOrphanedJambTeacherIds(
  jambSubjects: JambSubject[],
  assignments: JambAssignment[],
  teachers: Teacher[]
): string[] {
  const known = new Set((teachers || []).filter((t) => t && t.id).map((t) => t.id));
  const orphaned = new Set<string>();
  for (const sub of jambSubjects || []) {
    for (const tid of sub?.assignedTeacherIds || []) {
      if (!isPlaceholderOrSystemTeacherId(tid) && !known.has(tid)) orphaned.add(tid);
    }
  }
  for (const asg of assignments || []) {
    for (const tid of asg?.teacherIds || []) {
      if (!isPlaceholderOrSystemTeacherId(tid) && !known.has(tid)) orphaned.add(tid);
    }
  }
  return Array.from(orphaned);
}


