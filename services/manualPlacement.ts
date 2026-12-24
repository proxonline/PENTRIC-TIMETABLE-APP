import { Availability, Class, Room, Subject, Teacher, TimetableCell, TimetableGrid } from '../types';
import { DAYS, TIMETABLE_CONFIG } from '../constants';
import { checkTeacherBusyAtSlot, extractUniqueCellTeacherIds, findTimetableClashes } from './clashDetection';
import { getEligibleSubjectsForClass, getMaxTeachersPerSubjectSlot, isSubjectEligibleForClass, isTeacherQualifiedForSubject, resolveMaxPerDay } from './curriculum_eligibility';

export type PlacementSeverity = 'CRITICAL' | 'WARNING' | 'INFO';

export interface PlacementIssue {
  code:
    | 'RESERVED_WORSHIP'
    | 'WORSHIP_OUTSIDE_SLOT'
    | 'DOUBLE_PERIOD_OUT_OF_BOUNDS'
    | 'DOUBLE_PERIOD_BREAK_SPAN'
    | 'DOUBLE_PERIOD_OVERWRITE'
    | 'TEACHER_INTERCLASH'
    | 'ROOM_CLASH'
    | 'TEACHER_UNAVAILABLE'
    | 'TEACHER_AVOID'
    | 'TEACHER_PREFERRED'
    | 'INELIGIBLE_SUBJECT'
    | 'TEACHER_UNQUALIFIED'
    | 'TEACHER_CLASS_MISMATCH'
    | 'DAILY_LIMIT_EXCEEDED'
    | 'ADJACENT_DUPLICATE_SUBJECT'
    | 'WEEKLY_QUOTA_EXCEEDED'
    | 'WEEKLY_QUOTA_COMPLETED'
    | 'TEACHER_CONSECUTIVE_FATIGUE'
    | 'TEACHER_HEAVY_DAY_LOAD'
    | 'TEACHER_UNASSIGNED';
  severity: PlacementSeverity;
  title: string;
  message: string;
  day: number;
  period: number;
  conflictingClassNames?: string[];
}

export type TeacherSlotAvailabilityStatus =
  | 'PREFERRED'
  | 'FREE'
  | 'AVOID'
  | 'UNAVAILABLE'
  | 'BUSY_CLASH';

export interface TeacherSlotOption {
  teacher: Teacher;
  isQualified: boolean;
  isAssignedToClass: boolean;
  status: TeacherSlotAvailabilityStatus;
  conflictingClassNames: string[];
  dailyLoad: number;
  weeklyLoad: number;
  reason: string;
}

export interface PlacementEvaluationInput {
  grid: TimetableGrid | null | undefined;
  classId: string;
  day: number;
  period: number;
  subjectId: string; // '' = clear, 'FREE' = free period, else subject.id
  teacherId?: string;
  coTeacherId?: string;
  teacherIds?: string[];
  roomId?: string;
  isDouble?: boolean;
  classes: Class[];
  teachers: Teacher[];
  subjects: Subject[];
  rooms?: Room[];
  periodsPerDay?: number;
}

export interface PlacementEvaluationResult {
  canPlaceCleanly: boolean;
  hasCritical: boolean;
  hasWarning: boolean;
  issues: PlacementIssue[];
  criticalIssues: PlacementIssue[];
  warningIssues: PlacementIssue[];
  infoNotes: PlacementIssue[];
  affectedPeriods: number[];
  projectedWeeklyCount: number;
  requiredWeeklyCount: number;
  projectedDailyCount: number;
  maxDailyCount: number;
  teacherOptions: TeacherSlotOption[];
}

export interface ClassSubjectProgressItem {
  subject: Subject;
  placed: number;
  required: number;
  remaining: number;
  overBy: number;
  maxPerDay: number;
  dailyCounts: number[];
}

export interface ClassManualProgressSummary {
  classObj: Class;
  placedLessons: number;
  requiredLessons: number;
  freePeriods: number;
  emptySlots: number;
  instructionalCapacity: number;
  criticalClashCount: number;
  subjects: ClassSubjectProgressItem[];
}

export interface ManualGridAuditItem {
  id: string;
  severity: 'CRITICAL' | 'WARNING';
  category: 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH' | 'UNAVAILABLE' | 'ELIGIBILITY' | 'QUOTA' | 'WORSHIP' | 'UNASSIGNED_TEACHER';
  classId: string;
  className: string;
  day: number;
  period: number;
  message: string;
}

export interface ManualGridAuditSummary {
  criticalCount: number;
  warningCount: number;
  items: ManualGridAuditItem[];
  classProgress: Record<string, ClassManualProgressSummary>;
}

const DEFAULT_PERIODS_PER_DAY = TIMETABLE_CONFIG.PERIODS_PER_DAY;
const DAYS_COUNT = TIMETABLE_CONFIG.DAYS_COUNT;

export function buildWorshipCell(classId: string): TimetableCell {
  return {
    subjectId: 'WORSHIP',
    teacherId: 'SYSTEM',
    teacherIds: ['SYSTEM'],
    isManual: true,
    classId
  };
}

export function buildEmptyBlankTimetable(classes: Class[], periodsPerDay: number = DEFAULT_PERIODS_PER_DAY): TimetableGrid {
  const next: TimetableGrid = {};
  for (const cls of classes) {
    next[cls.id] = {};
    for (let d = 0; d < DAYS_COUNT; d++) {
      next[cls.id][d] = {};
      for (let p = 0; p < periodsPerDay; p++) {
        if (d === TIMETABLE_CONFIG.WORSHIP_DAY && p >= periodsPerDay - 2) {
          next[cls.id][d][p] = buildWorshipCell(cls.id);
        } else {
          next[cls.id][d][p] = null;
        }
      }
    }
  }
  return next;
}

export function normalizeManualGrid(
  sourceGrid: TimetableGrid | null | undefined,
  classes: Class[],
  periodsPerDay: number = DEFAULT_PERIODS_PER_DAY
): TimetableGrid {
  const next: TimetableGrid = {};
  const cloned = sourceGrid ? JSON.parse(JSON.stringify(sourceGrid)) : {};

  for (const cls of classes) {
    next[cls.id] = {};
    for (let d = 0; d < DAYS_COUNT; d++) {
      next[cls.id][d] = {};
      for (let p = 0; p < periodsPerDay; p++) {
        if (d === TIMETABLE_CONFIG.WORSHIP_DAY && p >= periodsPerDay - 2) {
          next[cls.id][d][p] = buildWorshipCell(cls.id);
        } else {
          const existingCell = cloned?.[cls.id]?.[d]?.[p] || null;
          if (existingCell && existingCell.subjectId === 'WORSHIP') {
            next[cls.id][d][p] = null;
          } else {
            next[cls.id][d][p] = existingCell;
          }
        }
      }
    }
  }
  return next;
}

function getSlotLabel(day: number, period: number): string {
  return `${DAYS[day] || `Day ${day + 1}`} P${period + 1}`;
}

export function checkRoomBusyAtSlot(
  grid: TimetableGrid | null | undefined,
  roomId: string | undefined,
  day: number,
  period: number,
  excludeClassId: string,
  classes: Class[] = []
): { busy: boolean; conflictingClassIds: string[]; conflictingClassNames: string[] } {
  if (!grid || !roomId) {
    return { busy: false, conflictingClassIds: [], conflictingClassNames: [] };
  }

  const conflictingClassIds: string[] = [];
  for (const cId of Object.keys(grid)) {
    if (cId === '_revisionId' || cId === excludeClassId) continue;
    const cell = grid[cId]?.[day]?.[period];
    if (!cell || !cell.subjectId || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
    if (cell.roomId === roomId) {
      conflictingClassIds.push(cId);
    }
  }

  const conflictingClassNames = conflictingClassIds.map(
    id => classes.find(c => c.id === id)?.name || id
  );

  return {
    busy: conflictingClassIds.length > 0,
    conflictingClassIds,
    conflictingClassNames
  };
}

function computeTeacherDayMetrics(
  grid: TimetableGrid | null | undefined,
  teacherId: string,
  day: number,
  targetClassId: string,
  proposedPeriods: number[],
  willTeachProposed: boolean
): { dailyLoad: number; maxConsecutiveStreak: number } {
  const occupiedPeriods = new Set<number>();

  if (grid) {
    for (const cId of Object.keys(grid)) {
      if (cId === '_revisionId') continue;
      for (let p = 0; p < DEFAULT_PERIODS_PER_DAY; p++) {
        if (cId === targetClassId && proposedPeriods.includes(p)) continue;
        const cell = grid[cId]?.[day]?.[p];
        if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
        if (extractUniqueCellTeacherIds(cell).includes(teacherId)) {
          occupiedPeriods.add(p);
        }
      }
    }
  }

  if (willTeachProposed) {
    for (const p of proposedPeriods) {
      occupiedPeriods.add(p);
    }
  }

  let maxStreak = 0;
  let currentStreak = 0;
  for (let p = 0; p < DEFAULT_PERIODS_PER_DAY; p++) {
    if (occupiedPeriods.has(p)) {
      currentStreak += 1;
      if (currentStreak > maxStreak) maxStreak = currentStreak;
    } else {
      currentStreak = 0;
    }
  }

  return {
    dailyLoad: occupiedPeriods.size,
    maxConsecutiveStreak: maxStreak
  };
}

function computeTeacherWeeklyLoad(grid: TimetableGrid | null | undefined, teacherId: string): number {
  if (!grid) return 0;
  let count = 0;
  for (const cId of Object.keys(grid)) {
    if (cId === '_revisionId') continue;
    const cGrid = grid[cId];
    if (!cGrid) continue;
    for (let d = 0; d < DAYS_COUNT; d++) {
      for (let p = 0; p < DEFAULT_PERIODS_PER_DAY; p++) {
        const cell = cGrid?.[d]?.[p];
        if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
        if (extractUniqueCellTeacherIds(cell).includes(teacherId)) {
          count += 1;
        }
      }
    }
  }
  return count;
}

export function getTeacherOptionsForSlot(
  grid: TimetableGrid | null | undefined,
  classObj: Class | undefined,
  subject: Subject | undefined,
  day: number,
  period: number,
  teachers: Teacher[],
  classes: Class[],
  isDouble: boolean = false
): TeacherSlotOption[] {
  const affectedPeriods = isDouble ? [period, period + 1] : [period];

  const options = teachers.map((teacher): TeacherSlotOption => {
    const isQualified = subject ? isTeacherQualifiedForSubject(teacher, subject) : true;
    const assignedClasses = teacher.assignedClasses || [];
    const isAssignedToClass =
      !classObj ||
      assignedClasses.length === 0 ||
      assignedClasses.includes(classObj.id) ||
      Boolean(teacher.classSubjects?.[classObj.id]?.length);

    const conflictingSet = new Set<string>();
    for (const p of affectedPeriods) {
      if (p < 0 || p >= DEFAULT_PERIODS_PER_DAY) continue;
      const busy = checkTeacherBusyAtSlot(grid, teacher.id, day, p, classObj?.id || '', classes);
      busy.conflictingClassNames.forEach(name => conflictingSet.add(name));
    }

    const conflictingClassNames = Array.from(conflictingSet);
    const { dailyLoad } = computeTeacherDayMetrics(grid, teacher.id, day, classObj?.id || '', [], false);
    const weeklyLoad = computeTeacherWeeklyLoad(grid, teacher.id);

    const avails = affectedPeriods
      .filter(p => p >= 0 && p < DEFAULT_PERIODS_PER_DAY)
      .map(p => teacher.availability?.[day]?.[p] || Availability.AVAILABLE);

    let status: TeacherSlotAvailabilityStatus = 'FREE';
    let reason = 'Available';

    if (conflictingClassNames.length > 0) {
      status = 'BUSY_CLASH';
      reason = `Teaching ${conflictingClassNames.join(', ')}`;
    } else if (avails.includes(Availability.UNAVAILABLE)) {
      status = 'UNAVAILABLE';
      reason = `Marked Unavailable at ${getSlotLabel(day, period)}`;
    } else if (avails.includes(Availability.AVOID)) {
      status = 'AVOID';
      reason = `Marked Avoid at ${getSlotLabel(day, period)}`;
    } else if (avails.every(a => a === Availability.PREFER)) {
      status = 'PREFERRED';
      reason = `Preferred slot`;
    }

    return {
      teacher,
      isQualified,
      isAssignedToClass,
      status,
      conflictingClassNames,
      dailyLoad,
      weeklyLoad,
      reason
    };
  });

  const statusRank: Record<TeacherSlotAvailabilityStatus, number> = {
    PREFERRED: 0,
    FREE: 1,
    AVOID: 2,
    UNAVAILABLE: 3,
    BUSY_CLASH: 4
  };

  return options.sort((a, b) => {
    if (a.isQualified !== b.isQualified) return a.isQualified ? -1 : 1;
    if (statusRank[a.status] !== statusRank[b.status]) return statusRank[a.status] - statusRank[b.status];
    if (a.isAssignedToClass !== b.isAssignedToClass) return a.isAssignedToClass ? -1 : 1;
    return a.weeklyLoad - b.weeklyLoad;
  });
}

export function evaluateManualPlacement(input: PlacementEvaluationInput): PlacementEvaluationResult {
  const {
    grid,
    classId,
    day,
    period,
    subjectId,
    teacherId,
    roomId,
    isDouble = false,
    classes,
    teachers,
    subjects,
    rooms = [],
    periodsPerDay = DEFAULT_PERIODS_PER_DAY
  } = input;

  const issues: PlacementIssue[] = [];
  const classObj = classes.find(c => c.id === classId);
  const subject = subjects.find(s => s.id === subjectId);
  const teacher = teacherId && teacherId !== 'SYSTEM' ? teachers.find(t => t.id === teacherId) : undefined;
  const maxTeachersForSlot = getMaxTeachersPerSubjectSlot(subject, subjectId);
  const allowCoTeaching = maxTeachersForSlot >= 2;
  const rawCoTeacherIds: string[] = [];
  if (allowCoTeaching) {
    if (Array.isArray(input.teacherIds)) {
      for (const id of input.teacherIds) {
        if (id && id !== 'SYSTEM' && id !== teacherId && !rawCoTeacherIds.includes(id)) {
          rawCoTeacherIds.push(id);
        }
      }
    }
    if (input.coTeacherId && input.coTeacherId !== 'SYSTEM' && input.coTeacherId !== teacherId && !rawCoTeacherIds.includes(input.coTeacherId)) {
      rawCoTeacherIds.push(input.coTeacherId);
    }
  }
  const coTeachers = rawCoTeacherIds
    .slice(0, Math.max(0, maxTeachersForSlot - 1))
    .map(id => teachers.find(t => t.id === id))
    .filter((t): t is Teacher => Boolean(t));
  const evaluatedTeachers = [teacher, ...coTeachers].filter((t): t is Teacher => Boolean(t));
  const room = roomId ? rooms.find(r => r.id === roomId) : undefined;
  const isClearOrFree = !subjectId || subjectId === 'FREE';
  const isEffectiveDouble = Boolean(isDouble && !isClearOrFree);
  const affectedPeriods = isEffectiveDouble ? [period, period + 1] : [period];

  const teacherOptions = getTeacherOptionsForSlot(
    grid,
    classObj,
    subject,
    day,
    period,
    teachers,
    classes,
    isEffectiveDouble
  );

  // 1. Friday Worship Reservation Guard
  const worshipStart = periodsPerDay - 2;
  if (day === TIMETABLE_CONFIG.WORSHIP_DAY && period >= worshipStart) {
    issues.push({
      code: 'RESERVED_WORSHIP',
      severity: 'CRITICAL',
      title: 'Reserved Friday Worship Slot',
      message: `Friday P${worshipStart + 1} and P${periodsPerDay} are reserved for School Worship and cannot be edited.`,
      day,
      period
    });
  } else if (isEffectiveDouble && day === TIMETABLE_CONFIG.WORSHIP_DAY && period + 1 >= worshipStart) {
    issues.push({
      code: 'RESERVED_WORSHIP',
      severity: 'CRITICAL',
      title: 'Double Period Enters Worship Slot',
      message: `A double period starting at Friday P${period + 1} overlaps with reserved Friday P${worshipStart + 1} Worship.`,
      day,
      period: period + 1
    });
  }

  if (subjectId === 'WORSHIP' && !(day === TIMETABLE_CONFIG.WORSHIP_DAY && period >= worshipStart)) {
    issues.push({
      code: 'WORSHIP_OUTSIDE_SLOT',
      severity: 'CRITICAL',
      title: 'Invalid Worship Placement',
      message: `Worship can only exist on Friday P${worshipStart + 1}–P${periodsPerDay}.`,
      day,
      period
    });
  }

  // 2. Double Period Structural Guards
  if (isEffectiveDouble) {
    if (period + 1 >= periodsPerDay) {
      issues.push({
        code: 'DOUBLE_PERIOD_OUT_OF_BOUNDS',
        severity: 'CRITICAL',
        title: 'Cannot Start Double Period on Last Period',
        message: `P${period + 1} is the final period of the day — there is no P${period + 2} to pair with.`,
        day,
        period
      });
    } else {
      // Check break boundaries: after P4 (index 3) is Short Break; after P7 (index 6) is Long Break
      if (period === 3 || period === 6) {
        issues.push({
          code: 'DOUBLE_PERIOD_BREAK_SPAN',
          severity: 'WARNING',
          title: 'Double Period Spans Break',
          message: `P${period + 1} and P${period + 2} are separated by ${period === 3 ? 'Short Break (15 min)' : 'Long Break (30 min)'}.`,
          day,
          period
        });
      }

      const nextSlotCell = grid?.[classId]?.[day]?.[period + 1];
      if (nextSlotCell && nextSlotCell.subjectId && nextSlotCell.subjectId !== 'FREE' && nextSlotCell.subjectId !== 'WORSHIP') {
        const nextSubName = subjects.find(s => s.id === nextSlotCell.subjectId)?.name || nextSlotCell.subjectId;
        issues.push({
          code: 'DOUBLE_PERIOD_OVERWRITE',
          severity: 'WARNING',
          title: `Overwrites P${period + 2} (${nextSubName})`,
          message: `Placing a 2X double period here will replace existing ${nextSubName} in ${getSlotLabel(day, period + 1)}.`,
          day,
          period: period + 1
        });
      }
    }
  }

  // If clearing or setting FREE period, compute metrics and return early
  if (isClearOrFree || subjectId === 'WORSHIP') {
    const criticalIssues = issues.filter(i => i.severity === 'CRITICAL');
    const warningIssues = issues.filter(i => i.severity === 'WARNING');
    const infoNotes = issues.filter(i => i.severity === 'INFO');
    return {
      canPlaceCleanly: criticalIssues.length === 0 && warningIssues.length === 0,
      hasCritical: criticalIssues.length > 0,
      hasWarning: warningIssues.length > 0,
      issues,
      criticalIssues,
      warningIssues,
      infoNotes,
      affectedPeriods: affectedPeriods.filter(p => p >= 0 && p < periodsPerDay),
      projectedWeeklyCount: 0,
      requiredWeeklyCount: 0,
      projectedDailyCount: 0,
      maxDailyCount: 0,
      teacherOptions
    };
  }

  // 3. Stream / Curriculum Eligibility Check
  if (classObj && subject && !isSubjectEligibleForClass(subject, classObj)) {
    issues.push({
      code: 'INELIGIBLE_SUBJECT',
      severity: 'CRITICAL',
      title: 'Curriculum Stream Mismatch',
      message: `${subject.name} (${subject.code || subject.id}) is not eligible for ${classObj.name} (${classObj.level || ''} ${classObj.stream || ''}).`,
      day,
      period
    });
  }

  // 4. Teacher Clashes, Availability, Qualification, Fatigue (supports primary + co-teacher on IRS/CRS)
  if (evaluatedTeachers.length === 0) {
    issues.push({
      code: 'TEACHER_UNASSIGNED',
      severity: 'WARNING',
      title: 'No Teacher Assigned',
      message: `No teacher selected yet for ${subject?.name || subjectId}. You can still draft the layout and assign a teacher later.`,
      day,
      period
    });
  } else {
    for (const evaluatedTeacher of evaluatedTeachers) {
      for (const p of affectedPeriods) {
        if (p < 0 || p >= periodsPerDay) continue;
        if (day === TIMETABLE_CONFIG.WORSHIP_DAY && p >= worshipStart) continue;

        const busyCheck = checkTeacherBusyAtSlot(grid, evaluatedTeacher.id, day, p, classId, classes);
        if (busyCheck.busy) {
          issues.push({
            code: 'TEACHER_INTERCLASH',
            severity: 'CRITICAL',
            title: 'Teacher Interclash Detected',
            message: `${evaluatedTeacher.name} is already scheduled in ${busyCheck.conflictingClassNames.join(', ')} at ${getSlotLabel(day, p)}.`,
            day,
            period: p,
            conflictingClassNames: busyCheck.conflictingClassNames
          });
        }

        const avail = evaluatedTeacher.availability?.[day]?.[p] || Availability.AVAILABLE;
        if (avail === Availability.UNAVAILABLE) {
          issues.push({
            code: 'TEACHER_UNAVAILABLE',
            severity: 'CRITICAL',
            title: 'Teacher Marked Unavailable',
            message: `${evaluatedTeacher.name} set ${getSlotLabel(day, p)} as UNAVAILABLE.`,
            day,
            period: p
          });
        } else if (avail === Availability.AVOID) {
          issues.push({
            code: 'TEACHER_AVOID',
            severity: 'WARNING',
            title: 'Teacher Preference: Avoid Slot',
            message: `${evaluatedTeacher.name} prefers to AVOID teaching at ${getSlotLabel(day, p)}.`,
            day,
            period: p
          });
        } else if (avail === Availability.PREFER) {
          issues.push({
            code: 'TEACHER_PREFERRED',
            severity: 'INFO',
            title: 'Preferred Teaching Slot',
            message: `${evaluatedTeacher.name} marked ${getSlotLabel(day, p)} as PREFERRED.`,
            day,
            period: p
          });
        }
      }

      if (subject && !isTeacherQualifiedForSubject(evaluatedTeacher, subject)) {
        issues.push({
          code: 'TEACHER_UNQUALIFIED',
          severity: 'WARNING',
          title: 'Teacher Subject Mismatch',
          message: `${evaluatedTeacher.name} does not list ${subject.name} in their taught subjects.`,
          day,
          period
        });
      }

      if (classObj && Array.isArray(evaluatedTeacher.assignedClasses) && evaluatedTeacher.assignedClasses.length > 0) {
        const assignedViaClassSubjects = Boolean(evaluatedTeacher.classSubjects?.[classObj.id]?.includes(subjectId));
        if (!evaluatedTeacher.assignedClasses.includes(classObj.id) && !assignedViaClassSubjects) {
          issues.push({
            code: 'TEACHER_CLASS_MISMATCH',
            severity: 'WARNING',
            title: 'Outside Assigned Classes',
            message: `${evaluatedTeacher.name} is not assigned to ${classObj.name} in faculty profile.`,
            day,
            period
          });
        }
      }

      const validAffected = affectedPeriods.filter(p => p >= 0 && p < periodsPerDay);
      const { dailyLoad, maxConsecutiveStreak } = computeTeacherDayMetrics(
        grid,
        evaluatedTeacher.id,
        day,
        classId,
        validAffected,
        true
      );
      if (maxConsecutiveStreak >= 3) {
        issues.push({
          code: 'TEACHER_CONSECUTIVE_FATIGUE',
          severity: 'WARNING',
          title: 'Consecutive Period Fatigue',
          message: `${evaluatedTeacher.name} would teach ${maxConsecutiveStreak} consecutive periods on ${DAYS[day]}.`,
          day,
          period
        });
      }
      if (dailyLoad >= 6) {
        issues.push({
          code: 'TEACHER_HEAVY_DAY_LOAD',
          severity: 'WARNING',
          title: 'Heavy Daily Teaching Load',
          message: `${evaluatedTeacher.name} would teach ${dailyLoad} periods on ${DAYS[day]}.`,
          day,
          period
        });
      }
    }
  }

  // 5. Room Clash Check
  if (roomId) {
    for (const p of affectedPeriods) {
      if (p < 0 || p >= periodsPerDay) continue;
      const roomCheck = checkRoomBusyAtSlot(grid, roomId, day, p, classId, classes);
      if (roomCheck.busy) {
        issues.push({
          code: 'ROOM_CLASH',
          severity: 'CRITICAL',
          title: 'Venue / Room Double-Booked',
          message: `${room?.name || roomId} is already occupied by ${roomCheck.conflictingClassNames.join(', ')} at ${getSlotLabel(day, p)}.`,
          day,
          period: p,
          conflictingClassNames: roomCheck.conflictingClassNames
        });
      }
    }
  }

  // 6. Weekly Quota & Daily Limit Checks for Subject in Class
  const validAffectedSet = new Set(affectedPeriods.filter(p => p >= 0 && p < periodsPerDay && !(day === TIMETABLE_CONFIG.WORSHIP_DAY && p >= worshipStart)));
  let projectedWeeklyCount = validAffectedSet.size;
  let projectedDailyCount = validAffectedSet.size;

  const classGrid = grid?.[classId];
  if (classGrid) {
    for (let d = 0; d < DAYS_COUNT; d++) {
      for (let p = 0; p < periodsPerDay; p++) {
        if (d === day && validAffectedSet.has(p)) continue;
        const cell = classGrid?.[d]?.[p];
        if (!cell || cell.subjectId !== subjectId) continue;
        projectedWeeklyCount += 1;
        if (d === day) projectedDailyCount += 1;
      }
    }
  }

  const requiredWeeklyCount = subject ? (subject.defaultPeriodCount || subject.periodsPerWeek || 3) : 0;
  const maxDailyCount = subject ? resolveMaxPerDay(subject) : 2;

  if (subject && requiredWeeklyCount > 0) {
    if (projectedWeeklyCount > requiredWeeklyCount) {
      issues.push({
        code: 'WEEKLY_QUOTA_EXCEEDED',
        severity: 'WARNING',
        title: 'Weekly Subject Quota Exceeded',
        message: `${subject.name} will have ${projectedWeeklyCount}/${requiredWeeklyCount} periods in ${classObj?.name || classId}.`,
        day,
        period
      });
    } else if (projectedWeeklyCount === requiredWeeklyCount) {
      issues.push({
        code: 'WEEKLY_QUOTA_COMPLETED',
        severity: 'INFO',
        title: 'Weekly Target Reached',
        message: `Completes all ${requiredWeeklyCount}/${requiredWeeklyCount} weekly periods for ${subject.name}.`,
        day,
        period
      });
    }
  }

  const effectiveDailyAllowed = isEffectiveDouble ? Math.max(maxDailyCount, 2) : maxDailyCount;
  if (subject && projectedDailyCount > effectiveDailyAllowed) {
    issues.push({
      code: 'DAILY_LIMIT_EXCEEDED',
      severity: 'WARNING',
      title: 'Daily Subject Limit Exceeded',
      message: `${subject.name} would appear ${projectedDailyCount} times on ${DAYS[day]} (recommended max ${effectiveDailyAllowed}/day).`,
      day,
      period
    });
  }

  // Adjacent duplicate check when NOT placing as 2X double period
  if (!isEffectiveDouble && subject) {
    const leftCell = period > 0 ? classGrid?.[day]?.[period - 1] : null;
    const rightCell = period + 1 < periodsPerDay ? classGrid?.[day]?.[period + 1] : null;
    const touchesSameLeft = leftCell?.subjectId === subjectId;
    const touchesSameRight = rightCell?.subjectId === subjectId;
    if (touchesSameLeft || touchesSameRight) {
      issues.push({
        code: 'ADJACENT_DUPLICATE_SUBJECT',
        severity: 'WARNING',
        title: 'Adjacent Same-Subject Period',
        message: `${subject.name} is already in an adjacent period on ${DAYS[day]}. Consider enabling 2X Double Period or moving to another period.`,
        day,
        period
      });
    }
  }

  const criticalIssues = issues.filter(i => i.severity === 'CRITICAL');
  const warningIssues = issues.filter(i => i.severity === 'WARNING');
  const infoNotes = issues.filter(i => i.severity === 'INFO');

  return {
    canPlaceCleanly: criticalIssues.length === 0 && warningIssues.length === 0,
    hasCritical: criticalIssues.length > 0,
    hasWarning: warningIssues.length > 0,
    issues,
    criticalIssues,
    warningIssues,
    infoNotes,
    affectedPeriods: Array.from(validAffectedSet),
    projectedWeeklyCount,
    requiredWeeklyCount,
    projectedDailyCount,
    maxDailyCount: effectiveDailyAllowed,
    teacherOptions
  };
}

export function applyManualSlotPlacement(
  grid: TimetableGrid | null | undefined,
  params: {
    classId: string;
    day: number;
    period: number;
    subjectId: string;
    teacherId?: string;
    coTeacherId?: string;
    teacherIds?: string[];
    roomId?: string;
    isDouble?: boolean;
    classes: Class[];
    periodsPerDay?: number;
  }
): TimetableGrid {
  const {
    classId,
    day,
    period,
    subjectId,
    teacherId,
    coTeacherId,
    teacherIds,
    roomId,
    isDouble = false,
    classes,
    periodsPerDay = DEFAULT_PERIODS_PER_DAY
  } = params;

  const nextGrid = normalizeManualGrid(grid, classes, periodsPerDay);
  const worshipStart = periodsPerDay - 2;

  if (day === TIMETABLE_CONFIG.WORSHIP_DAY && period >= worshipStart) {
    nextGrid[classId][day][period] = buildWorshipCell(classId);
    return nextGrid;
  }

  if (!subjectId) {
    nextGrid[classId][day][period] = null;
    return nextGrid;
  }

  if (subjectId === 'FREE') {
    nextGrid[classId][day][period] = {
      subjectId: 'FREE',
      teacherId: 'SYSTEM',
      teacherIds: ['SYSTEM'],
      isManual: true,
      classId
    };
    return nextGrid;
  }

  const orderedIds: string[] = [];
  const pushClean = (raw?: string) => {
    if (!raw || raw === '' || raw === 'SYSTEM') return;
    if (!orderedIds.includes(raw)) orderedIds.push(raw);
  };
  if (Array.isArray(teacherIds) && teacherIds.length > 0) {
    teacherIds.forEach(pushClean);
  } else {
    pushClean(teacherId);
    pushClean(coTeacherId);
  }
  const resolvedTeacherIds = orderedIds.length > 0 ? orderedIds : ['SYSTEM'];
  const resolvedTeacherId = resolvedTeacherIds[0];

  const canPlaceDouble =
    isDouble &&
    period + 1 < periodsPerDay &&
    !(day === TIMETABLE_CONFIG.WORSHIP_DAY && period + 1 >= worshipStart);

  nextGrid[classId][day][period] = {
    subjectId,
    teacherId: resolvedTeacherId,
    teacherIds: resolvedTeacherIds,
    roomId: roomId || undefined,
    isDouble: canPlaceDouble,
    isManual: true,
    classId
  };

  if (canPlaceDouble) {
    nextGrid[classId][day][period + 1] = {
      subjectId,
      teacherId: resolvedTeacherId,
      teacherIds: resolvedTeacherIds,
      roomId: roomId || undefined,
      isDouble: true,
      isManual: true,
      classId
    };
  }

  return nextGrid;
}

export function getClassManualProgress(
  grid: TimetableGrid | null | undefined,
  classObj: Class,
  subjects: Subject[],
  periodsPerDay: number = DEFAULT_PERIODS_PER_DAY
): ClassManualProgressSummary {
  const eligible = getEligibleSubjectsForClass(classObj, subjects);
  const classGrid = grid?.[classObj.id];

  const countsBySubject: Record<string, number> = {};
  const dailyBySubject: Record<string, number[]> = {};
  let placedLessons = 0;
  let freePeriods = 0;
  let emptySlots = 0;

  for (let d = 0; d < DAYS_COUNT; d++) {
    for (let p = 0; p < periodsPerDay; p++) {
      if (d === TIMETABLE_CONFIG.WORSHIP_DAY && p >= periodsPerDay - 2) continue;
      const cell = classGrid?.[d]?.[p];
      if (!cell || !cell.subjectId) {
        emptySlots += 1;
      } else if (cell.subjectId === 'FREE') {
        freePeriods += 1;
      } else if (cell.subjectId !== 'WORSHIP') {
        placedLessons += 1;
        countsBySubject[cell.subjectId] = (countsBySubject[cell.subjectId] || 0) + 1;
        if (!dailyBySubject[cell.subjectId]) dailyBySubject[cell.subjectId] = [0, 0, 0, 0, 0];
        dailyBySubject[cell.subjectId][d] += 1;
      }
    }
  }

  const subjectItems: ClassSubjectProgressItem[] = eligible.map(sub => {
    const required = sub.defaultPeriodCount || sub.periodsPerWeek || 3;
    const placed = countsBySubject[sub.id] || 0;
    return {
      subject: sub,
      placed,
      required,
      remaining: Math.max(0, required - placed),
      overBy: Math.max(0, placed - required),
      maxPerDay: resolveMaxPerDay(sub),
      dailyCounts: dailyBySubject[sub.id] || [0, 0, 0, 0, 0]
    };
  });

  // Also include any non-eligible subject already placed in the class grid so user sees it clearly
  for (const placedSubId of Object.keys(countsBySubject)) {
    if (!eligible.some(e => e.id === placedSubId)) {
      const subObj = subjects.find(s => s.id === placedSubId);
      if (subObj) {
        const placed = countsBySubject[placedSubId];
        subjectItems.push({
          subject: subObj,
          placed,
          required: 0,
          remaining: 0,
          overBy: placed,
          maxPerDay: resolveMaxPerDay(subObj),
          dailyCounts: dailyBySubject[placedSubId] || [0, 0, 0, 0, 0]
        });
      }
    }
  }

  const requiredLessons = eligible.reduce(
    (sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 3),
    0
  );

  return {
    classObj,
    placedLessons,
    requiredLessons,
    freePeriods,
    emptySlots,
    instructionalCapacity: (DAYS_COUNT * periodsPerDay) - 2,
    criticalClashCount: 0,
    subjects: subjectItems
  };
}

export function scanManualGridSummary(
  grid: TimetableGrid | null | undefined,
  classes: Class[],
  subjects: Subject[],
  teachers: Teacher[],
  rooms: Room[] = [],
  periodsPerDay: number = DEFAULT_PERIODS_PER_DAY
): ManualGridAuditSummary {
  const items: ManualGridAuditItem[] = [];
  const classProgress: Record<string, ClassManualProgressSummary> = {};
  const classCriticalCounts: Record<string, number> = {};

  for (const cls of classes) {
    classProgress[cls.id] = getClassManualProgress(grid, cls, subjects, periodsPerDay);
    classCriticalCounts[cls.id] = 0;
  }

  if (!grid) {
    return { criticalCount: 0, warningCount: 0, items: [], classProgress };
  }

  // 1. Interclashes & Extraclashes via canonical clash detection
  const clashReport = findTimetableClashes(grid, classes, teachers, subjects);
  for (const ic of clashReport.interclashes) {
    const icClassIds = ic.classIds || [];
    const firstClassId = icClassIds[0] || classes[0]?.id || '';
    const firstClassName = classes.find(c => c.id === firstClassId)?.name || firstClassId;
    icClassIds.forEach(cId => {
      classCriticalCounts[cId] = (classCriticalCounts[cId] || 0) + 1;
    });
    items.push({
      id: `ic_${ic.teacherId || 't'}_${ic.day}_${ic.period}`,
      severity: 'CRITICAL',
      category: 'INTER_CLASH',
      classId: firstClassId,
      className: firstClassName,
      day: ic.day,
      period: ic.period,
      message: ic.message
    });
  }

  for (const ec of [...clashReport.extraclashMultiTeacher, ...clashReport.extraclashMultiSubject]) {
    const targetClassId = ec.classId || classes[0]?.id || '';
    const clsName = classes.find(c => c.id === targetClassId)?.name || targetClassId;
    if (targetClassId) {
      classCriticalCounts[targetClassId] = (classCriticalCounts[targetClassId] || 0) + 1;
    }
    items.push({
      id: `ec_${targetClassId}_${ec.day}_${ec.period}`,
      severity: 'CRITICAL',
      category: 'EXTRA_CLASH',
      classId: targetClassId,
      className: clsName,
      day: ec.day,
      period: ec.period,
      message: ec.message
    });
  }

  // 2. Room Clashes, Unavailable Teachers, Ineligible Subjects, Unassigned Teachers
  const roomOccupancy = new Map<string, { roomId: string; day: number; period: number; classIds: string[] }>();

  for (const cls of classes) {
    const cGrid = grid[cls.id];
    if (!cGrid) continue;
    for (let d = 0; d < DAYS_COUNT; d++) {
      for (let p = 0; p < periodsPerDay; p++) {
        const cell = cGrid?.[d]?.[p];
        if (!cell || !cell.subjectId || cell.subjectId === 'FREE') continue;

        const worshipStart = periodsPerDay - 2;
        if (d === TIMETABLE_CONFIG.WORSHIP_DAY && p >= worshipStart) {
          if (cell.subjectId !== 'WORSHIP') {
            classCriticalCounts[cls.id] = (classCriticalCounts[cls.id] || 0) + 1;
            items.push({
              id: `w_${cls.id}_${d}_${p}`,
              severity: 'CRITICAL',
              category: 'WORSHIP',
              classId: cls.id,
              className: cls.name,
              day: d,
              period: p,
              message: `${cls.name} has ${cell.subjectId} in reserved Friday P${p + 1} Worship slot.`
            });
          }
          continue;
        }

        if (cell.subjectId === 'WORSHIP') continue;

        const sub = subjects.find(s => s.id === cell.subjectId);
        if (sub && !isSubjectEligibleForClass(sub, cls)) {
          classCriticalCounts[cls.id] = (classCriticalCounts[cls.id] || 0) + 1;
          items.push({
            id: `el_${cls.id}_${d}_${p}`,
            severity: 'CRITICAL',
            category: 'ELIGIBILITY',
            classId: cls.id,
            className: cls.name,
            day: d,
            period: p,
            message: `${sub.name} is ineligible for ${cls.name} on ${getSlotLabel(d, p)}.`
          });
        }

        const tIds = extractUniqueCellTeacherIds(cell);
        if (tIds.length === 0) {
          items.push({
            id: `ut_${cls.id}_${d}_${p}`,
            severity: 'WARNING',
            category: 'UNASSIGNED_TEACHER',
            classId: cls.id,
            className: cls.name,
            day: d,
            period: p,
            message: `${cls.name} ${getSlotLabel(d, p)} (${sub?.name || cell.subjectId}) has no teacher assigned.`
          });
        } else {
          for (const tId of tIds) {
            const tObj = teachers.find(t => t.id === tId);
            const av = tObj?.availability?.[d]?.[p];
            if (av === Availability.UNAVAILABLE) {
              classCriticalCounts[cls.id] = (classCriticalCounts[cls.id] || 0) + 1;
              items.push({
                id: `av_${cls.id}_${tId}_${d}_${p}`,
                severity: 'CRITICAL',
                category: 'UNAVAILABLE',
                classId: cls.id,
                className: cls.name,
                day: d,
                period: p,
                message: `${tObj?.name || tId} is unavailable at ${getSlotLabel(d, p)} (${cls.name} · ${sub?.name || cell.subjectId}).`
              });
            }
          }
        }

        if (cell.roomId) {
          const rKey = `${cell.roomId}\0${d}\0${p}`;
          const existing = roomOccupancy.get(rKey) || { roomId: cell.roomId, day: d, period: p, classIds: [] };
          existing.classIds.push(cls.id);
          roomOccupancy.set(rKey, existing);
        }
      }
    }
  }

  for (const rEntry of roomOccupancy.values()) {
    if (rEntry.classIds.length > 1) {
      const roomName = rooms.find(r => r.id === rEntry.roomId)?.name || rEntry.roomId;
      const classNames = rEntry.classIds.map(id => classes.find(c => c.id === id)?.name || id);
      rEntry.classIds.forEach(cId => {
        classCriticalCounts[cId] = (classCriticalCounts[cId] || 0) + 1;
      });
      items.push({
        id: `rm_${rEntry.roomId}_${rEntry.day}_${rEntry.period}`,
        severity: 'CRITICAL',
        category: 'ROOM_CLASH',
        classId: rEntry.classIds[0],
        className: classNames[0],
        day: rEntry.day,
        period: rEntry.period,
        message: `Venue clash: ${roomName} double-booked by ${classNames.join(', ')} on ${getSlotLabel(rEntry.day, rEntry.period)}.`
      });
    }
  }

  // Subject weekly over-allocation warnings
  for (const cls of classes) {
    const progress = classProgress[cls.id];
    progress.criticalClashCount = classCriticalCounts[cls.id] || 0;
    for (const item of progress.subjects) {
      if (item.overBy > 0 && item.required > 0) {
        items.push({
          id: `qt_${cls.id}_${item.subject.id}`,
          severity: 'WARNING',
          category: 'QUOTA',
          classId: cls.id,
          className: cls.name,
          day: 0,
          period: 0,
          message: `${cls.name}: ${item.subject.name} exceeds weekly target (${item.placed}/${item.required}).`
        });
      }
    }
  }

  const criticalCount = items.filter(i => i.severity === 'CRITICAL').length;
  const warningCount = items.filter(i => i.severity === 'WARNING').length;

  return {
    criticalCount,
    warningCount,
    items,
    classProgress
  };
}
