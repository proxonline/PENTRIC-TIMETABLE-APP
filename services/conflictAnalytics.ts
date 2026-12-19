import { ALL_CLASSES, ALL_SUBJECTS, DAYS, PERIODS, TIMETABLE_CONFIG } from '../constants';
import { Class, Conflict, Subject, Teacher, TimetableGrid } from '../types';
import {
  extractActiveCellSubjectIds,
  extractUniqueCellTeacherIds,
  findTimetableClashes
} from './clashDetection';
import { detectGridConflicts } from './generator';
import { resolveMaxPerDay } from './curriculum_eligibility';

export type ConflictFilterKind = 'ALL' | 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH' | 'BALANCE';

export interface SlotConflictItem {
  id: string;
  category: 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH' | 'BALANCE';
  kindLabel: string;
  severity: 'CRITICAL' | 'WARNING';
  day: number;
  period: number;
  classId?: string;
  classIds?: string[];
  classNames: string[];
  teacherId?: string;
  teacherIds?: string[];
  teacherNames: string[];
  subjectNames: string[];
  message: string;
}

export interface SlotConflictBucket {
  day: number;
  period: number;
  dayLabel: string;
  periodLabel: string;
  periodTime: string;
  isWorshipSlot: boolean;
  interclashCount: number;
  extraclashTeacherCount: number;
  extraclashSubjectCount: number;
  roomClashCount: number;
  warningCount: number;
  totalCritical: number;
  totalIssues: number;
  activeLessonCount: number;
  assignedTeacherCount: number;
  unassignedTeacherCount: number;
  distinctTeachersCount: number;
  items: SlotConflictItem[];
}

export interface ClassConflictSummary {
  classId: string;
  className: string;
  interclash: number;
  extraclash: number;
  roomClash: number;
  warning: number;
  total: number;
  critical: number;
}

export interface DayConflictSummary {
  day: number;
  dayLabel: string;
  shortLabel: string;
  interclash: number;
  extraclash: number;
  roomClash: number;
  warning: number;
  total: number;
  critical: number;
}

export interface PeriodContentionSummary {
  period: number;
  periodLabel: string;
  periodTime: string;
  avgActiveClasses: number;
  maxActiveClasses: number;
  avgDistinctTeachers: number;
  interclash: number;
  extraclash: number;
  roomClash: number;
  warning: number;
  totalCritical: number;
  totalIssues: number;
}

export interface ConflictAnalyticsSummary {
  hasGrid: boolean;
  totalClasses: number;
  totalActiveLessons: number;
  totalInterclashes: number;
  totalExtraclashTeachers: number;
  totalExtraclashSubjects: number;
  totalExtraclashes: number;
  totalRoomClashes: number;
  totalWarnings: number;
  totalCritical: number;
  totalIssues: number;
  affectedSlotsCount: number;
  peakContentionSlot: { day: number; period: number; label: string; activeLessons: number; critical: number } | null;
  mostAffectedClass: ClassConflictSummary | null;
  matrix: SlotConflictBucket[][]; // [day 0..4][period 0..7]
  allItems: SlotConflictItem[];
  byClass: ClassConflictSummary[];
  byDay: DayConflictSummary[];
  byPeriod: PeriodContentionSummary[];
}

function resolveClassName(classId: string, classes: Class[]): string {
  return classes.find(c => c.id === classId)?.name || ALL_CLASSES.find(c => c.id === classId)?.name || classId;
}

function resolveTeacherName(teacherId: string, teachers: Teacher[]): string {
  return teachers.find(t => t.id === teacherId)?.name || teacherId;
}

function resolveSubjectName(subjectId: string, subjects: Subject[]): string {
  return subjects.find(s => s.id === subjectId)?.name || ALL_SUBJECTS.find(s => s.id === subjectId)?.name || subjectId;
}

export function buildConflictAnalyticsData(
  grid: TimetableGrid | null | undefined,
  classes: Class[],
  teachers: Teacher[],
  subjects: Subject[]
): ConflictAnalyticsSummary {
  const daysCount = TIMETABLE_CONFIG.DAYS_COUNT;
  const periodsCount = TIMETABLE_CONFIG.PERIODS_PER_DAY;
  const effectiveClasses = classes.length > 0 ? classes : ALL_CLASSES;
  const effectiveSubjects = subjects.length > 0 ? subjects : ALL_SUBJECTS;

  const matrix: SlotConflictBucket[][] = [];
  for (let d = 0; d < daysCount; d++) {
    const row: SlotConflictBucket[] = [];
    for (let p = 0; p < periodsCount; p++) {
      row.push({
        day: d,
        period: p,
        dayLabel: DAYS[d] || `Day ${d + 1}`,
        periodLabel: PERIODS[p]?.label || `P${p + 1}`,
        periodTime: PERIODS[p]?.time || '',
        isWorshipSlot: d === TIMETABLE_CONFIG.WORSHIP_DAY && p >= TIMETABLE_CONFIG.WORSHIP_START_PERIOD,
        interclashCount: 0,
        extraclashTeacherCount: 0,
        extraclashSubjectCount: 0,
        roomClashCount: 0,
        warningCount: 0,
        totalCritical: 0,
        totalIssues: 0,
        activeLessonCount: 0,
        assignedTeacherCount: 0,
        unassignedTeacherCount: 0,
        distinctTeachersCount: 0,
        items: []
      });
    }
    matrix.push(row);
  }

  const gridClassIds = grid
    ? Object.keys(grid).filter(k => k !== '_revisionId' && grid[k] && typeof grid[k] === 'object')
    : [];
  const hasGrid = gridClassIds.length > 0;

  if (!hasGrid || !grid) {
    return {
      hasGrid: false,
      totalClasses: effectiveClasses.length,
      totalActiveLessons: 0,
      totalInterclashes: 0,
      totalExtraclashTeachers: 0,
      totalExtraclashSubjects: 0,
      totalExtraclashes: 0,
      totalRoomClashes: 0,
      totalWarnings: 0,
      totalCritical: 0,
      totalIssues: 0,
      affectedSlotsCount: 0,
      peakContentionSlot: null,
      mostAffectedClass: null,
      matrix,
      allItems: [],
      byClass: [],
      byDay: DAYS.map((dayLabel, d) => ({
        day: d,
        dayLabel,
        shortLabel: dayLabel.slice(0, 3),
        interclash: 0,
        extraclash: 0,
        roomClash: 0,
        warning: 0,
        total: 0,
        critical: 0
      })),
      byPeriod: PERIODS.slice(0, periodsCount).map((per, p) => ({
        period: p,
        periodLabel: per.label,
        periodTime: per.time,
        avgActiveClasses: 0,
        maxActiveClasses: 0,
        avgDistinctTeachers: 0,
        interclash: 0,
        extraclash: 0,
        roomClash: 0,
        warning: 0,
        totalCritical: 0,
        totalIssues: 0
      }))
    };
  }

  // Track slot occupancy & distinct teachers per (day, period)
  let totalActiveLessons = 0;
  for (let d = 0; d < daysCount; d++) {
    for (let p = 0; p < periodsCount; p++) {
      const teacherSet = new Set<string>();
      const bucket = matrix[d][p];
      for (const cId of gridClassIds) {
        const rawCell = grid[cId]?.[d]?.[p];
        if (!rawCell) continue;
        const cellsToInspect = Array.isArray(rawCell) ? rawCell : [rawCell];
        let hasActiveSubject = false;
        let hasTeacher = false;
        for (const item of cellsToInspect) {
          if (!item || typeof item !== 'object') continue;
          const sid = typeof item.subjectId === 'string' ? item.subjectId.trim() : '';
          if (!sid || sid === 'FREE' || sid === 'WORSHIP') continue;
          hasActiveSubject = true;
          const tids = extractUniqueCellTeacherIds(item);
          if (tids.length > 0) {
            hasTeacher = true;
            tids.forEach(tid => teacherSet.add(tid));
          }
        }
        if (hasActiveSubject) {
          bucket.activeLessonCount += 1;
          totalActiveLessons += 1;
          if (hasTeacher) bucket.assignedTeacherCount += 1;
          else bucket.unassignedTeacherCount += 1;
        }
      }
      bucket.distinctTeachersCount = teacherSet.size;
    }
  }

  const classMap = new Map<string, ClassConflictSummary>();
  const ensureClassSummary = (cId: string): ClassConflictSummary => {
    let existing = classMap.get(cId);
    if (!existing) {
      existing = {
        classId: cId,
        className: resolveClassName(cId, effectiveClasses),
        interclash: 0,
        extraclash: 0,
        roomClash: 0,
        warning: 0,
        total: 0,
        critical: 0
      };
      classMap.set(cId, existing);
    }
    return existing;
  };
  for (const cId of gridClassIds) {
    ensureClassSummary(cId);
  }

  const allItems: SlotConflictItem[] = [];
  const clashReport = findTimetableClashes(grid, effectiveClasses, teachers, effectiveSubjects);
  const gridConflicts: Conflict[] = detectGridConflicts(grid, effectiveClasses, effectiveSubjects, teachers);

  // 1. Interclashes (detailed with all conflicting classIds)
  clashReport.interclashes.forEach((ic, idx) => {
    const classIds = ic.classIds || [];
    const classNames = classIds.map(cId => resolveClassName(cId, effectiveClasses));
    const teacherIds = ic.teacherId ? [ic.teacherId] : [];
    const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
    const subjectNames = Array.from(
      new Set(
        classIds.flatMap(cId => {
          const cell = grid[cId]?.[ic.day]?.[ic.period];
          return extractActiveCellSubjectIds(cell).map(sid => resolveSubjectName(sid, effectiveSubjects));
        })
      )
    );

    const item: SlotConflictItem = {
      id: `inter-${ic.day}-${ic.period}-${ic.teacherId || idx}`,
      category: 'INTER_CLASH',
      kindLabel: 'Interclash (Teacher Double-Booked)',
      severity: 'CRITICAL',
      day: ic.day,
      period: ic.period,
      classIds,
      classNames,
      teacherId: ic.teacherId,
      teacherIds,
      teacherNames,
      subjectNames,
      message: ic.message
    };
    allItems.push(item);

    const bucket = matrix[ic.day]?.[ic.period];
    if (bucket) {
      bucket.interclashCount += 1;
      bucket.totalCritical += 1;
      bucket.totalIssues += 1;
      bucket.items.push(item);
    }
    for (const cId of classIds) {
      const cs = ensureClassSummary(cId);
      cs.interclash += 1;
      cs.critical += 1;
      cs.total += 1;
    }
  });

  // 2. Extraclash Multi-Teacher
  clashReport.extraclashMultiTeacher.forEach((ec, idx) => {
    const cId = ec.classId || '';
    const classIds = cId ? [cId] : [];
    const classNames = classIds.map(id => resolveClassName(id, effectiveClasses));
    const teacherIds = ec.teacherIds || [];
    const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
    const cell = cId ? grid[cId]?.[ec.day]?.[ec.period] : null;
    const subjectNames = extractActiveCellSubjectIds(cell).map(sid => resolveSubjectName(sid, effectiveSubjects));

    const item: SlotConflictItem = {
      id: `extra-teacher-${ec.day}-${ec.period}-${cId}-${idx}`,
      category: 'EXTRA_CLASH',
      kindLabel: 'Extraclash (2+ Teachers in One Class)',
      severity: 'CRITICAL',
      day: ec.day,
      period: ec.period,
      classId: cId,
      classIds,
      classNames,
      teacherIds,
      teacherNames,
      subjectNames,
      message: ec.message
    };
    allItems.push(item);

    const bucket = matrix[ec.day]?.[ec.period];
    if (bucket) {
      bucket.extraclashTeacherCount += 1;
      bucket.totalCritical += 1;
      bucket.totalIssues += 1;
      bucket.items.push(item);
    }
    if (cId) {
      const cs = ensureClassSummary(cId);
      cs.extraclash += 1;
      cs.critical += 1;
      cs.total += 1;
    }
  });

  // 3. Extraclash Multi-Subject
  clashReport.extraclashMultiSubject.forEach((ecSub, idx) => {
    const cId = ecSub.classId || '';
    const classIds = cId ? [cId] : [];
    const classNames = classIds.map(id => resolveClassName(id, effectiveClasses));
    const cell = cId ? grid[cId]?.[ecSub.day]?.[ecSub.period] : null;
    const subjectNames = extractActiveCellSubjectIds(cell).map(sid => resolveSubjectName(sid, effectiveSubjects));

    const item: SlotConflictItem = {
      id: `extra-sub-${ecSub.day}-${ecSub.period}-${cId}-${idx}`,
      category: 'EXTRA_CLASH',
      kindLabel: 'Extraclash (2+ Subjects in One Slot)',
      severity: 'CRITICAL',
      day: ecSub.day,
      period: ecSub.period,
      classId: cId,
      classIds,
      classNames,
      teacherIds: [],
      teacherNames: [],
      subjectNames,
      message: ecSub.message
    };
    allItems.push(item);

    const bucket = matrix[ecSub.day]?.[ecSub.period];
    if (bucket) {
      bucket.extraclashSubjectCount += 1;
      bucket.totalCritical += 1;
      bucket.totalIssues += 1;
      bucket.items.push(item);
    }
    if (cId) {
      const cs = ensureClassSummary(cId);
      cs.extraclash += 1;
      cs.critical += 1;
      cs.total += 1;
    }
  });

  // 4. Venue / Room Clashes and Rule/Balance Warnings from detectGridConflicts
  const alreadyCoveredMessages = new Set(clashReport.summaryMessages);
  for (const gc of gridConflicts) {
    if (gc.day === undefined || gc.period === undefined) continue;
    if (alreadyCoveredMessages.has(gc.message)) continue;

    if (gc.category === 'ROOM_CLASH') {
      const affectedClasses = gridClassIds.filter(cId => {
        const cell = grid[cId]?.[gc.day!]?.[gc.period!];
        return cell && cell.roomId && cell.roomId === gc.roomId;
      });
      const item: SlotConflictItem = {
        id: gc.id,
        category: 'ROOM_CLASH',
        kindLabel: 'Venue / Room Double-Booked',
        severity: 'CRITICAL',
        day: gc.day,
        period: gc.period,
        classIds: affectedClasses,
        classNames: affectedClasses.map(id => resolveClassName(id, effectiveClasses)),
        teacherIds: [],
        teacherNames: [],
        subjectNames: [],
        message: gc.message
      };
      allItems.push(item);

      const bucket = matrix[gc.day]?.[gc.period];
      if (bucket) {
        bucket.roomClashCount += 1;
        bucket.totalCritical += 1;
        bucket.totalIssues += 1;
        bucket.items.push(item);
      }
      for (const cId of affectedClasses) {
        const cs = ensureClassSummary(cId);
        cs.roomClash += 1;
        cs.critical += 1;
        cs.total += 1;
      }
    } else if (gc.type === 'CRITICAL') {
      // Structural violations (Worship, foreign class contamination, ineligible subject)
      const cId = gc.classId || '';
      const item: SlotConflictItem = {
        id: gc.id,
        category: gc.category === 'EXTRA_CLASH' ? 'EXTRA_CLASH' : 'INTER_CLASH',
        kindLabel: 'Constraint Violation',
        severity: 'CRITICAL',
        day: gc.day,
        period: gc.period,
        classId: cId || undefined,
        classIds: cId ? [cId] : [],
        classNames: cId ? [resolveClassName(cId, effectiveClasses)] : [],
        teacherIds: gc.teacherId ? [gc.teacherId] : [],
        teacherNames: gc.teacherId ? [resolveTeacherName(gc.teacherId, teachers)] : [],
        subjectNames: gc.subjectId ? [resolveSubjectName(gc.subjectId, effectiveSubjects)] : [],
        message: gc.message
      };
      allItems.push(item);
      const bucket = matrix[gc.day]?.[gc.period];
      if (bucket) {
        if (item.category === 'EXTRA_CLASH') bucket.extraclashSubjectCount += 1;
        else bucket.interclashCount += 1;
        bucket.totalCritical += 1;
        bucket.totalIssues += 1;
        bucket.items.push(item);
      }
      if (cId) {
        const cs = ensureClassSummary(cId);
        if (item.category === 'EXTRA_CLASH') cs.extraclash += 1;
        else cs.interclash += 1;
        cs.critical += 1;
        cs.total += 1;
      }
    } else if (gc.type === 'WARNING') {
      const cId = gc.classId || '';
      const cell = cId ? grid[cId]?.[gc.day]?.[gc.period] : null;
      const subjectId =
        (cell && typeof cell.subjectId === 'string' && cell.subjectId.trim()) ||
        (typeof gc.subjectId === 'string' && gc.subjectId.trim()) ||
        '';
      const subObj = subjectId
        ? effectiveSubjects.find(s => s.id === subjectId) || ALL_SUBJECTS.find(s => s.id === subjectId)
        : undefined;
      const subjectLabel = subjectId ? (subObj?.name || subjectId) : '';
      const dayLabel = DAYS[gc.day] || `Day ${gc.day + 1}`;

      let repeatPeriods: string[] = [];
      if (cId && subjectId && grid[cId]?.[gc.day]) {
        for (let pp = 0; pp < periodsCount; pp++) {
          const pCell = grid[cId]?.[gc.day]?.[pp];
          if (pCell && pCell.subjectId === subjectId) {
            repeatPeriods.push(PERIODS[pp]?.label || `P${pp + 1}`);
          }
        }
      }

      const allowedMax = subObj ? resolveMaxPerDay(subObj) : undefined;
      const countOnDay = repeatPeriods.length;
      const enrichedMessage = subjectLabel
        ? countOnDay > 1
          ? `${subjectLabel} appears ${countOnDay}× on ${dayLabel} (${repeatPeriods.join(', ')}) — balance notice, not a teacher clash${
              allowedMax !== undefined
                ? `. Daily limit: ${allowedMax}/day${countOnDay <= allowedMax ? ' (within limit)' : ' (above limit)'}.`
                : '.'
            }`
          : `${subjectLabel} repeated on ${dayLabel} — balance notice, not a teacher clash.`
        : gc.message;

      const item: SlotConflictItem = {
        id: gc.id,
        category: 'BALANCE',
        kindLabel: 'Balance Warning (Same-Day Repeat)',
        severity: 'WARNING',
        day: gc.day,
        period: gc.period,
        classId: cId || undefined,
        classIds: cId ? [cId] : [],
        classNames: cId ? [resolveClassName(cId, effectiveClasses)] : [],
        teacherIds: [],
        teacherNames: [],
        subjectNames: subjectLabel ? [subjectLabel] : [],
        message: enrichedMessage
      };
      allItems.push(item);

      const bucket = matrix[gc.day]?.[gc.period];
      if (bucket) {
        bucket.warningCount += 1;
        bucket.totalIssues += 1;
        bucket.items.push(item);
      }
      if (cId) {
        const cs = ensureClassSummary(cId);
        cs.warning += 1;
        cs.total += 1;
      }
    }
  }

  // Aggregate Day, Period, and KPI summaries
  let totalInterclashes = 0;
  let totalExtraclashTeachers = 0;
  let totalExtraclashSubjects = 0;
  let totalRoomClashes = 0;
  let totalWarnings = 0;
  let affectedSlotsCount = 0;
  let peakContentionSlot: ConflictAnalyticsSummary['peakContentionSlot'] = null;

  const byDay: DayConflictSummary[] = [];
  for (let d = 0; d < daysCount; d++) {
    let interclash = 0;
    let extraclash = 0;
    let roomClash = 0;
    let warning = 0;
    for (let p = 0; p < periodsCount; p++) {
      const b = matrix[d][p];
      interclash += b.interclashCount;
      extraclash += b.extraclashTeacherCount + b.extraclashSubjectCount;
      roomClash += b.roomClashCount;
      warning += b.warningCount;

      totalInterclashes += b.interclashCount;
      totalExtraclashTeachers += b.extraclashTeacherCount;
      totalExtraclashSubjects += b.extraclashSubjectCount;
      totalRoomClashes += b.roomClashCount;
      totalWarnings += b.warningCount;

      if (b.totalIssues > 0) affectedSlotsCount += 1;

      if (
        !peakContentionSlot ||
        b.totalCritical > peakContentionSlot.critical ||
        (b.totalCritical === peakContentionSlot.critical && b.activeLessonCount > peakContentionSlot.activeLessons)
      ) {
        peakContentionSlot = {
          day: d,
          period: p,
          label: `${DAYS[d].slice(0, 3)} · ${PERIODS[p]?.label || `P${p + 1}`}`,
          activeLessons: b.activeLessonCount,
          critical: b.totalCritical
        };
      }
    }
    const critical = interclash + extraclash + roomClash;
    byDay.push({
      day: d,
      dayLabel: DAYS[d],
      shortLabel: DAYS[d].slice(0, 3),
      interclash,
      extraclash,
      roomClash,
      warning,
      critical,
      total: critical + warning
    });
  }

  const byPeriod: PeriodContentionSummary[] = [];
  for (let p = 0; p < periodsCount; p++) {
    let sumLessons = 0;
    let maxLessons = 0;
    let sumTeachers = 0;
    let interclash = 0;
    let extraclash = 0;
    let roomClash = 0;
    let warning = 0;

    for (let d = 0; d < daysCount; d++) {
      const b = matrix[d][p];
      sumLessons += b.activeLessonCount;
      maxLessons = Math.max(maxLessons, b.activeLessonCount);
      sumTeachers += b.distinctTeachersCount;
      interclash += b.interclashCount;
      extraclash += b.extraclashTeacherCount + b.extraclashSubjectCount;
      roomClash += b.roomClashCount;
      warning += b.warningCount;
    }

    const totalCritical = interclash + extraclash + roomClash;
    byPeriod.push({
      period: p,
      periodLabel: PERIODS[p]?.label || `P${p + 1}`,
      periodTime: PERIODS[p]?.time || '',
      avgActiveClasses: Number((sumLessons / daysCount).toFixed(1)),
      maxActiveClasses: maxLessons,
      avgDistinctTeachers: Number((sumTeachers / daysCount).toFixed(1)),
      interclash,
      extraclash,
      roomClash,
      warning,
      totalCritical,
      totalIssues: totalCritical + warning
    });
  }

  const byClass = Array.from(classMap.values()).sort(
    (a, b) => b.critical - a.critical || b.total - a.total || a.className.localeCompare(b.className)
  );
  const mostAffectedClass = byClass.find(c => c.total > 0) || null;
  const totalExtraclashes = totalExtraclashTeachers + totalExtraclashSubjects;
  const totalCritical = totalInterclashes + totalExtraclashes + totalRoomClashes;

  return {
    hasGrid: true,
    totalClasses: gridClassIds.length,
    totalActiveLessons,
    totalInterclashes,
    totalExtraclashTeachers,
    totalExtraclashSubjects,
    totalExtraclashes,
    totalRoomClashes,
    totalWarnings,
    totalCritical,
    totalIssues: totalCritical + totalWarnings,
    affectedSlotsCount,
    peakContentionSlot,
    mostAffectedClass,
    matrix,
    allItems,
    byClass,
    byDay,
    byPeriod
  };
}
