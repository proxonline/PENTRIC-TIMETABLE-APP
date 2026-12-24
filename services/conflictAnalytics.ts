import { ALL_CLASSES, ALL_SUBJECTS, DAYS, PERIODS, TIMETABLE_CONFIG } from '../constants';
import { AppSettings, Class, Conflict, Room, Subject, Teacher, TimetableGrid } from '../types';
import { buildBellSchedule } from './bellSchedule';
import {
  extractActiveCellSubjectIds,
  extractUniqueCellTeacherIds,
  findTimetableClashes
} from './clashDetection';
import { detectGridConflicts } from './generator';
import { buildPersonalTeacherTimetable } from './teacherDashboardUtils';

export type ConflictFilterKind = 'ALL' | 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH';

export interface ConflictOccurrence {
  classId?: string;
  className: string;
  subjectId?: string;
  subjectName: string;
  teacherId?: string;
  teacherName?: string;
  roomId?: string;
  roomName?: string;
  isDouble?: boolean;
  isJamb?: boolean;
  isManual?: boolean;
}

export interface SlotConflictItem {
  id: string;
  category: 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH' | 'BALANCE';
  kindLabel: string;
  severity: 'CRITICAL' | 'WARNING';
  day: number;
  period: number;
  dayLabel: string;
  periodLabel: string;
  periodTime: string;
  classId?: string;
  classIds?: string[];
  classNames: string[];
  teacherId?: string;
  teacherIds?: string[];
  teacherNames: string[];
  roomId?: string;
  roomNames: string[];
  subjectNames: string[];
  occurrences: ConflictOccurrence[];
  repeatPeriods?: string[];
  freePeriodsSameDay: string[];
  plainSummary: string;
  howToFix: string;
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

function resolveRoomName(roomId: string | undefined, rooms: Room[]): string | undefined {
  if (!roomId) return undefined;
  return rooms.find(r => r.id === roomId)?.name || roomId;
}

function formatList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

function getTeacherFreePeriodsForDay(
  grid: TimetableGrid,
  gridClassIds: string[],
  teacherId: string | undefined,
  day: number,
  periodsCount: number,
  periodLabels: string[]
): string[] {
  if (!teacherId) return [];
  const free: string[] = [];
  for (let p = 0; p < periodsCount; p++) {
    if (day === TIMETABLE_CONFIG.WORSHIP_DAY && p >= TIMETABLE_CONFIG.WORSHIP_START_PERIOD) continue;
    let busy = false;
    for (const cId of gridClassIds) {
      const rawCell = grid[cId]?.[day]?.[p];
      if (!rawCell) continue;
      const entries = Array.isArray(rawCell) ? rawCell : [rawCell];
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const sid = typeof entry.subjectId === 'string' ? entry.subjectId.trim() : '';
        if (!sid || sid === 'FREE' || sid === 'WORSHIP') continue;
        if (extractUniqueCellTeacherIds(entry).includes(teacherId)) {
          busy = true;
          break;
        }
      }
      if (busy) break;
    }
    if (!busy) free.push(periodLabels[p] || `P${p + 1}`);
  }
  return free;
}

function buildOccurrenceFromCell(
  cell: any,
  classId: string,
  classes: Class[],
  teachers: Teacher[],
  subjects: Subject[],
  rooms: Room[]
): ConflictOccurrence {
  const cName = resolveClassName(classId, classes);
  const sids = extractActiveCellSubjectIds(cell);
  const displaySubject =
    typeof cell?._displaySubject === 'string' && cell._displaySubject.trim()
      ? cell._displaySubject.trim()
      : sids.length > 0
        ? sids.map(sid => resolveSubjectName(sid, subjects)).join(' / ')
        : 'Unassigned subject';
  const tids = extractUniqueCellTeacherIds(cell);
  const tName = tids.length > 0 ? tids.map(tid => resolveTeacherName(tid, teachers)).join(' & ') : undefined;
  const rId = typeof cell?.roomId === 'string' && cell.roomId.trim() ? cell.roomId.trim() : undefined;
  return {
    classId,
    className: cName,
    subjectId: sids[0],
    subjectName: displaySubject,
    teacherId: tids[0],
    teacherName: tName,
    roomId: rId,
    roomName: resolveRoomName(rId, rooms),
    isDouble: Boolean(cell?.isDouble),
    isJamb: Boolean(cell?.isJamb),
    isManual: Boolean(cell?.isManual)
  };
}

export function buildConflictAnalyticsData(
  grid: TimetableGrid | null | undefined,
  classes: Class[],
  teachers: Teacher[],
  subjects: Subject[],
  rooms: Room[] = [],
  settings?: Partial<AppSettings>
): ConflictAnalyticsSummary {
  const daysCount = TIMETABLE_CONFIG.DAYS_COUNT;
  const periodsCount = TIMETABLE_CONFIG.PERIODS_PER_DAY;
  const effectiveClasses = classes.length > 0 ? classes : ALL_CLASSES;
  const effectiveSubjects = subjects.length > 0 ? subjects : ALL_SUBJECTS;
  const bellPeriods = settings ? buildBellSchedule(settings).periods : PERIODS;
  const periodLabels = Array.from({ length: periodsCount }, (_, p) => bellPeriods[p]?.label || PERIODS[p]?.label || `P${p + 1}`);
  const periodTimes = Array.from({ length: periodsCount }, (_, p) => bellPeriods[p]?.time || PERIODS[p]?.time || '');

  const matrix: SlotConflictBucket[][] = [];
  for (let d = 0; d < daysCount; d++) {
    const row: SlotConflictBucket[] = [];
    for (let p = 0; p < periodsCount; p++) {
      row.push({
        day: d,
        period: p,
        dayLabel: DAYS[d] || `Day ${d + 1}`,
        periodLabel: periodLabels[p],
        periodTime: periodTimes[p],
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
      byPeriod: Array.from({ length: periodsCount }, (_, p) => ({
        period: p,
        periodLabel: periodLabels[p],
        periodTime: periodTimes[p],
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

  // 1. Interclashes (Teacher Double-Booked in 2+ classes at the same time)
  clashReport.interclashes.forEach((ic, idx) => {
    const classIds = ic.classIds || [];
    const classNames = classIds.map(cId => resolveClassName(cId, effectiveClasses));
    const teacherIds = ic.teacherId ? [ic.teacherId] : [];
    const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
    const primaryTeacherName = teacherNames[0] || 'A teacher';
    const dayLabel = DAYS[ic.day] || `Day ${ic.day + 1}`;
    const pLabel = periodLabels[ic.period] || `P${ic.period + 1}`;
    const pTime = periodTimes[ic.period] || '';

    const occurrences: ConflictOccurrence[] = classIds.map(cId => {
      const cell = grid[cId]?.[ic.day]?.[ic.period];
      const occ = buildOccurrenceFromCell(cell, cId, effectiveClasses, teachers, effectiveSubjects, rooms);
      return { ...occ, teacherId: ic.teacherId, teacherName: primaryTeacherName };
    });

    const subjectNames = Array.from(new Set(occurrences.map(o => o.subjectName).filter(Boolean)));
    const roomNames = Array.from(new Set(occurrences.map(o => o.roomName).filter((r): r is string => Boolean(r))));
    const freePeriodsSameDay = getTeacherFreePeriodsForDay(grid, gridClassIds, ic.teacherId, ic.day, periodsCount, periodLabels);

    const occSummary = occurrences.map(o => `${o.className} (${o.subjectName}${o.roomName ? ` · ${o.roomName}` : ''})`);
    const plainSummary = `${primaryTeacherName} is scheduled in ${classIds.length} classes at the same time: ${formatList(occSummary)}.`;
    const howToFix =
      freePeriodsSameDay.length > 0
        ? `Move one of these classes to a free ${dayLabel} period for ${primaryTeacherName} (e.g. ${freePeriodsSameDay.slice(0, 4).join(', ')}), or assign another teacher.`
        : `Move one of these classes to another day/period, or assign a different available teacher.`;

    const item: SlotConflictItem = {
      id: `inter-${ic.day}-${ic.period}-${ic.teacherId || idx}`,
      category: 'INTER_CLASH',
      kindLabel: 'Teacher Double-Booked',
      severity: 'CRITICAL',
      day: ic.day,
      period: ic.period,
      dayLabel,
      periodLabel: pLabel,
      periodTime: pTime,
      classIds,
      classNames,
      teacherId: ic.teacherId,
      teacherIds,
      teacherNames,
      roomNames,
      subjectNames,
      occurrences,
      freePeriodsSameDay,
      plainSummary,
      howToFix,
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

  // 1b. Declared-Subject Schedule Clashes (open/clash-blocked slots from teachers' classSubjects/subjectsTaught
  // that auto-bind skipped to avoid double-booking, which teachers still see in red on My Timetable)
  const seenInterKeys = new Set<string>(
    allItems
      .filter(i => i.category === 'INTER_CLASH')
      .map(i => `${i.day}::${i.period}::${i.teacherId || ''}`)
  );

  for (const t of teachers) {
    if (!t || !t.id) continue;
    if (
      t.isApproved === false ||
      t.approvalStatus === 'PENDING' ||
      t.approvalStatus === 'REJECTED' ||
      (t as any).isDisabled === true ||
      (t as any).status === 'DISABLED' ||
      t.isCompleted === false
    ) {
      continue;
    }

    const personalResult = buildPersonalTeacherTimetable({
      teacherId: t.id,
      teacher: t,
      grid,
      configuredSubjects: effectiveSubjects,
      configuredClasses: effectiveClasses,
      allTeachers: teachers,
      settings
    });

    for (const clash of personalResult.clashes) {
      if (!clash.kinds.includes('INTER_CLASH')) continue;
      const dedupeKey = `${clash.dayIndex}::${clash.periodIndex}::${t.id}`;
      if (seenInterKeys.has(dedupeKey)) continue;
      seenInterKeys.add(dedupeKey);

      const dayLabel = DAYS[clash.dayIndex] || clash.dayName || `Day ${clash.dayIndex + 1}`;
      const pLabel = periodLabels[clash.periodIndex] || clash.periodLabel || `P${clash.periodIndex + 1}`;
      const pTime = periodTimes[clash.periodIndex] || '';

      const occurrences: ConflictOccurrence[] = clash.occurrences.map(occ => {
        const rawCell = grid[occ.classId]?.[clash.dayIndex]?.[clash.periodIndex];
        const entries = Array.isArray(rawCell) ? rawCell : rawCell ? [rawCell] : [];
        const matchedEntry = entries.find((e: any) => e && e.subjectId === occ.subjectId) || entries[0];
        const isBound = matchedEntry ? extractUniqueCellTeacherIds(matchedEntry).includes(t.id) : false;
        const rId =
          typeof matchedEntry?.roomId === 'string' && matchedEntry.roomId.trim()
            ? matchedEntry.roomId.trim()
            : undefined;
        return {
          classId: occ.classId,
          className: occ.className,
          subjectId: occ.subjectId,
          subjectName: occ.subjectName,
          teacherId: t.id,
          teacherName: isBound ? t.name : `${t.name} (declared — not yet assigned)`,
          roomId: rId,
          roomName: resolveRoomName(rId, rooms),
          isDouble: Boolean(matchedEntry?.isDouble),
          isJamb: Boolean(matchedEntry?.isJamb),
          isManual: Boolean(matchedEntry?.isManual)
        };
      });

      const uniqueClassIds = Array.from(new Set(occurrences.map(o => o.classId).filter((id): id is string => Boolean(id))));
      const classNames = Array.from(new Set(occurrences.map(o => o.className)));
      const subjectNames = Array.from(new Set(occurrences.map(o => o.subjectName).filter(Boolean)));
      const roomNames = Array.from(new Set(occurrences.map(o => o.roomName).filter((r): r is string => Boolean(r))));
      const freePeriodsSameDay = getTeacherFreePeriodsForDay(grid, gridClassIds, t.id, clash.dayIndex, periodsCount, periodLabels);

      const occSummary = occurrences.map(o => `${o.className} (${o.subjectName}${o.roomName ? ` · ${o.roomName}` : ''})`);
      const plainSummary = `${t.name} has a clash across ${classNames.length} classes at the same time: ${formatList(occSummary)}.`;
      const howToFix =
        freePeriodsSameDay.length > 0
          ? `Move one of these lessons to a free ${dayLabel} period for ${t.name} (e.g. ${freePeriodsSameDay.slice(0, 4).join(', ')}), assign another teacher, or ask ${t.name} to update their selected classes/subjects.`
          : `Move one of these lessons to another day/period, assign a different teacher, or have ${t.name} update their selected classes/subjects.`;

      const item: SlotConflictItem = {
        id: `inter-declared-${clash.dayIndex}-${clash.periodIndex}-${t.id}`,
        category: 'INTER_CLASH',
        kindLabel: 'Teacher Schedule Clash',
        severity: 'CRITICAL',
        day: clash.dayIndex,
        period: clash.periodIndex,
        dayLabel,
        periodLabel: pLabel,
        periodTime: pTime,
        classIds: uniqueClassIds,
        classNames,
        teacherId: t.id,
        teacherIds: [t.id],
        teacherNames: [t.name],
        roomNames,
        subjectNames,
        occurrences,
        freePeriodsSameDay,
        plainSummary,
        howToFix,
        message: clash.messages.join(' ')
      };
      allItems.push(item);

      const bucket = matrix[clash.dayIndex]?.[clash.periodIndex];
      if (bucket) {
        bucket.interclashCount += 1;
        bucket.totalCritical += 1;
        bucket.totalIssues += 1;
        bucket.items.push(item);
      }
      for (const cId of uniqueClassIds) {
        const cs = ensureClassSummary(cId);
        cs.interclash += 1;
        cs.critical += 1;
        cs.total += 1;
      }
    }
  }

  // 2. Extraclash Multi-Teacher (2+ teachers in the same class slot)
  clashReport.extraclashMultiTeacher.forEach((ec, idx) => {
    const cId = ec.classId || '';
    const classIds = cId ? [cId] : [];
    const classNames = classIds.map(id => resolveClassName(id, effectiveClasses));
    const cName = classNames[0] || cId || 'This class';
    const teacherIds = ec.teacherIds || [];
    const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
    const cell = cId ? grid[cId]?.[ec.day]?.[ec.period] : null;
    const dayLabel = DAYS[ec.day] || `Day ${ec.day + 1}`;
    const pLabel = periodLabels[ec.period] || `P${ec.period + 1}`;
    const pTime = periodTimes[ec.period] || '';

    const subjectIds = extractActiveCellSubjectIds(cell);
    const subjectLabel =
      typeof cell?._displaySubject === 'string' && cell._displaySubject.trim()
        ? cell._displaySubject.trim()
        : subjectIds.length > 0
          ? subjectIds.map(sid => resolveSubjectName(sid, effectiveSubjects)).join(' / ')
          : 'Unassigned subject';
    const rId = typeof cell?.roomId === 'string' && cell.roomId.trim() ? cell.roomId.trim() : undefined;
    const rName = resolveRoomName(rId, rooms);

    const occurrences: ConflictOccurrence[] = teacherIds.map(tid => ({
      classId: cId,
      className: cName,
      subjectId: subjectIds[0],
      subjectName: subjectLabel,
      teacherId: tid,
      teacherName: resolveTeacherName(tid, teachers),
      roomId: rId,
      roomName: rName,
      isDouble: Boolean(cell?.isDouble),
      isJamb: Boolean(cell?.isJamb),
      isManual: Boolean(cell?.isManual)
    }));

    const subjectNames = subjectIds.map(sid => resolveSubjectName(sid, effectiveSubjects));
    const roomNames = rName ? [rName] : [];
    const plainSummary = `${cName} has ${teacherNames.length} teachers assigned to ${subjectLabel} at the same time: ${formatList(teacherNames)}.`;
    const howToFix = `Open ${cName} at ${dayLabel} ${pLabel} and keep only the assigned teacher(s) allowed for ${subjectLabel}.`;

    const item: SlotConflictItem = {
      id: `extra-teacher-${ec.day}-${ec.period}-${cId}-${idx}`,
      category: 'EXTRA_CLASH',
      kindLabel: 'Multiple Teachers in One Class',
      severity: 'CRITICAL',
      day: ec.day,
      period: ec.period,
      dayLabel,
      periodLabel: pLabel,
      periodTime: pTime,
      classId: cId,
      classIds,
      classNames,
      teacherIds,
      teacherNames,
      roomId: rId,
      roomNames,
      subjectNames,
      occurrences,
      freePeriodsSameDay: [],
      plainSummary,
      howToFix,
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

  // 3. Extraclash Multi-Subject (2+ subjects overlapping in one class slot)
  clashReport.extraclashMultiSubject.forEach((ecSub, idx) => {
    const cId = ecSub.classId || '';
    const classIds = cId ? [cId] : [];
    const classNames = classIds.map(id => resolveClassName(id, effectiveClasses));
    const cName = classNames[0] || cId || 'This class';
    const rawCell = cId ? grid[cId]?.[ecSub.day]?.[ecSub.period] : null;
    const dayLabel = DAYS[ecSub.day] || `Day ${ecSub.day + 1}`;
    const pLabel = periodLabels[ecSub.period] || `P${ecSub.period + 1}`;
    const pTime = periodTimes[ecSub.period] || '';

    const subjectIds = extractActiveCellSubjectIds(rawCell);
    const subjectNames = subjectIds.map(sid => resolveSubjectName(sid, effectiveSubjects));
    const entries = Array.isArray(rawCell) ? rawCell : rawCell ? [rawCell] : [];
    const teacherIdSet = new Set<string>();
    const roomNameSet = new Set<string>();
    const occurrences: ConflictOccurrence[] = [];

    if (entries.length > 1) {
      for (const entry of entries) {
        if (!entry || typeof entry !== 'object') continue;
        const occ = buildOccurrenceFromCell(entry, cId, effectiveClasses, teachers, effectiveSubjects, rooms);
        if (occ.teacherId) teacherIdSet.add(occ.teacherId);
        if (occ.roomName) roomNameSet.add(occ.roomName);
        occurrences.push(occ);
      }
    } else {
      const tids = extractUniqueCellTeacherIds(rawCell);
      tids.forEach(tid => teacherIdSet.add(tid));
      const rId = typeof rawCell?.roomId === 'string' && rawCell.roomId.trim() ? rawCell.roomId.trim() : undefined;
      const rName = resolveRoomName(rId, rooms);
      if (rName) roomNameSet.add(rName);
      for (const sid of subjectIds) {
        occurrences.push({
          classId: cId,
          className: cName,
          subjectId: sid,
          subjectName: resolveSubjectName(sid, effectiveSubjects),
          teacherId: tids[0],
          teacherName: tids.length > 0 ? tids.map(t => resolveTeacherName(t, teachers)).join(' & ') : undefined,
          roomId: rId,
          roomName: rName
        });
      }
    }

    const teacherIds = Array.from(teacherIdSet);
    const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
    const roomNames = Array.from(roomNameSet);
    const plainSummary = `${cName} has ${subjectNames.length} subjects overlapping in the same period: ${formatList(subjectNames)}.`;
    const howToFix = `Open ${cName} at ${dayLabel} ${pLabel} and move one of these subjects to another open period.`;

    const item: SlotConflictItem = {
      id: `extra-sub-${ecSub.day}-${ecSub.period}-${cId}-${idx}`,
      category: 'EXTRA_CLASH',
      kindLabel: 'Multiple Subjects in One Class',
      severity: 'CRITICAL',
      day: ecSub.day,
      period: ecSub.period,
      dayLabel,
      periodLabel: pLabel,
      periodTime: pTime,
      classId: cId,
      classIds,
      classNames,
      teacherIds,
      teacherNames,
      roomNames,
      subjectNames,
      occurrences,
      freePeriodsSameDay: [],
      plainSummary,
      howToFix,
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
    const dayLabel = DAYS[gc.day] || `Day ${gc.day + 1}`;
    const pLabel = periodLabels[gc.period] || `P${gc.period + 1}`;
    const pTime = periodTimes[gc.period] || '';

    if (gc.category === 'ROOM_CLASH') {
      const affectedClasses = gridClassIds.filter(cId => {
        const cell = grid[cId]?.[gc.day!]?.[gc.period!];
        return cell && cell.roomId && cell.roomId === gc.roomId;
      });
      const rName = resolveRoomName(gc.roomId, rooms) || gc.roomId || 'Same room';
      const occurrences = affectedClasses.map(cId =>
        buildOccurrenceFromCell(grid[cId]?.[gc.day!]?.[gc.period!], cId, effectiveClasses, teachers, effectiveSubjects, rooms)
      );
      const teacherIds = Array.from(new Set(occurrences.map(o => o.teacherId).filter((t): t is string => Boolean(t))));
      const teacherNames = teacherIds.map(tid => resolveTeacherName(tid, teachers));
      const subjectNames = Array.from(new Set(occurrences.map(o => o.subjectName).filter(Boolean)));
      const classNames = affectedClasses.map(id => resolveClassName(id, effectiveClasses));
      const occSummary = occurrences.map(o => `${o.className} (${o.subjectName}${o.teacherName ? ` · ${o.teacherName}` : ''})`);
      const plainSummary = `${rName} is booked by ${affectedClasses.length} classes at the same time: ${formatList(occSummary)}.`;
      const howToFix = `Assign one of these classes to a different available room or move it to another period.`;

      const item: SlotConflictItem = {
        id: gc.id,
        category: 'ROOM_CLASH',
        kindLabel: 'Room Double-Booked',
        severity: 'CRITICAL',
        day: gc.day,
        period: gc.period,
        dayLabel,
        periodLabel: pLabel,
        periodTime: pTime,
        classIds: affectedClasses,
        classNames,
        teacherIds,
        teacherNames,
        roomId: gc.roomId,
        roomNames: [rName],
        subjectNames,
        occurrences,
        freePeriodsSameDay: [],
        plainSummary,
        howToFix,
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
      const cell = cId ? grid[cId]?.[gc.day]?.[gc.period] : null;
      const occurrences: ConflictOccurrence[] = cId && cell
        ? [buildOccurrenceFromCell(cell, cId, effectiveClasses, teachers, effectiveSubjects, rooms)]
        : [];
      const tIds = gc.teacherId ? [gc.teacherId] : occurrences.map(o => o.teacherId).filter((t): t is string => Boolean(t));
      const tNames = Array.from(new Set(tIds.map(tid => resolveTeacherName(tid, teachers))));
      const sNames = gc.subjectId
        ? [resolveSubjectName(gc.subjectId, effectiveSubjects)]
        : Array.from(new Set(occurrences.map(o => o.subjectName).filter(Boolean)));
      const rNames = Array.from(new Set(occurrences.map(o => o.roomName).filter((r): r is string => Boolean(r))));

      const item: SlotConflictItem = {
        id: gc.id,
        category: gc.category === 'EXTRA_CLASH' ? 'EXTRA_CLASH' : 'INTER_CLASH',
        kindLabel: 'Schedule Rule Violation',
        severity: 'CRITICAL',
        day: gc.day,
        period: gc.period,
        dayLabel,
        periodLabel: pLabel,
        periodTime: pTime,
        classId: cId || undefined,
        classIds: cId ? [cId] : [],
        classNames: cId ? [resolveClassName(cId, effectiveClasses)] : [],
        teacherId: gc.teacherId,
        teacherIds: Array.from(new Set(tIds)),
        teacherNames: tNames,
        roomNames: rNames,
        subjectNames: sNames,
        occurrences,
        freePeriodsSameDay: [],
        plainSummary: gc.message,
        howToFix: `Open ${cId ? resolveClassName(cId, effectiveClasses) : 'this class'} at ${dayLabel} ${pLabel} and replace or remove the invalid lesson.`,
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
    }
    // Skip unimportant soft balance warnings (e.g. same-day subject repeat notices)
  }

  // Sort items so CRITICAL clashes always appear before soft WARNINGs
  allItems.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'CRITICAL' ? -1 : 1;
    const catRank: Record<SlotConflictItem['category'], number> = {
      INTER_CLASH: 0,
      EXTRA_CLASH: 1,
      ROOM_CLASH: 2,
      BALANCE: 3
    };
    if (catRank[a.category] !== catRank[b.category]) return catRank[a.category] - catRank[b.category];
    return a.day - b.day || a.period - b.period;
  });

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
          label: `${DAYS[d].slice(0, 3)} · ${periodLabels[p]}`,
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
      periodLabel: periodLabels[p],
      periodTime: periodTimes[p],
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
