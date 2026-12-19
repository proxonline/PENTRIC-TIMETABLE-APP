import { DAYS } from '../constants';
import { Class, Subject, Teacher, TimetableGrid } from '../types';
import { getMaxTeachersPerSubjectSlot } from './curriculum_eligibility';

export interface GridClashDetail {
  kind: 'INTER_CLASH' | 'EXTRA_CLASH_MULTI_TEACHER' | 'EXTRA_CLASH_MULTI_SUBJECT';
  message: string;
  day: number;
  period: number;
  teacherId?: string;
  classId?: string;
  classIds?: string[];
  teacherIds?: string[];
}

export interface GridClashReport {
  hasClashes: boolean;
  interclashes: GridClashDetail[];
  extraclashMultiTeacher: GridClashDetail[];
  extraclashMultiSubject: GridClashDetail[];
  summaryMessages: string[];
}

export function isPlaceholderOrSystemTeacherId(id?: string | null): boolean {
  if (!id || typeof id !== 'string') return true;
  const clean = id.trim().toLowerCase();
  return clean === '' || clean === 'system' || clean === 'unassigned' || clean === 'none' || clean === 'null';
}

export function extractUniqueCellTeacherIds(cell: any): string[] {
  if (!cell || typeof cell !== 'object') return [];
  const seen = new Set<string>();
  const ordered: string[] = [];

  const addId = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (isPlaceholderOrSystemTeacherId(trimmed)) return;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      ordered.push(trimmed);
    }
  };

  if (Array.isArray(cell.teacherIds)) {
    for (const id of cell.teacherIds) {
      addId(id);
    }
  }
  addId(cell.teacherId);

  return ordered;
}

export function extractActiveCellSubjectIds(cell: any): string[] {
  if (!cell) return [];
  const collect = (item: any, out: Set<string>) => {
    if (!item || typeof item !== 'object') return;
    if (typeof item.subjectId === 'string') {
      const sid = item.subjectId.trim();
      if (sid && sid !== 'FREE' && sid !== 'WORSHIP') {
        out.add(sid);
      }
    }
    if (Array.isArray(item.subjects)) {
      for (const s of item.subjects) {
        if (typeof s === 'string' && s.trim() && s.trim() !== 'FREE' && s.trim() !== 'WORSHIP') {
          out.add(s.trim());
        } else if (s && typeof s === 'object') {
          collect(s, out);
        }
      }
    }
    if (Array.isArray(item.subjectIds)) {
      for (const s of item.subjectIds) {
        if (typeof s === 'string' && s.trim() && s.trim() !== 'FREE' && s.trim() !== 'WORSHIP') {
          out.add(s.trim());
        }
      }
    }
  };

  const out = new Set<string>();
  if (Array.isArray(cell)) {
    for (const entry of cell) {
      collect(entry, out);
    }
  } else {
    collect(cell, out);
  }
  return Array.from(out);
}

export function hasCellMultipleSubjects(cell: any): boolean {
  if (!cell) return false;
  if (Array.isArray(cell)) {
    const activeEntries = cell.filter(
      (item: any) => item && typeof item.subjectId === 'string' && item.subjectId.trim() !== '' && item.subjectId !== 'FREE' && item.subjectId !== 'WORSHIP'
    );
    if (activeEntries.length > 1) return true;
  }
  return extractActiveCellSubjectIds(cell).length > 1;
}

function resolveClassName(classId: string, classes?: Class[]): string {
  const found = classes?.find(c => c.id === classId);
  return found?.name || classId;
}

function resolveTeacherName(teacherId: string, teachers?: Teacher[]): string {
  const found = teachers?.find(t => t.id === teacherId);
  return found?.name || teacherId;
}

function resolveSubjectName(subjectId: string, subjects?: Subject[]): string {
  const found = subjects?.find(s => s.id === subjectId);
  return found?.name || subjectId;
}

export function checkTeacherBusyAtSlot(
  grid: TimetableGrid | null | undefined,
  teacherId: string,
  day: number,
  period: number,
  excludeClassId?: string,
  classes?: Class[],
  excludeJambAssignmentId?: string
): { busy: boolean; conflictingClassIds: string[]; conflictingClassNames: string[] } {
  if (!grid || typeof grid !== 'object' || isPlaceholderOrSystemTeacherId(teacherId)) {
    return { busy: false, conflictingClassIds: [], conflictingClassNames: [] };
  }

  const targetTid = teacherId.trim();
  const conflictingClassIds: string[] = [];

  for (const cId of Object.keys(grid)) {
    if (cId === '_revisionId' || cId === excludeClassId) continue;
    const cell = grid[cId]?.[day]?.[period];
    if (!cell) continue;
    if (typeof cell.subjectId === 'string' && (cell.subjectId === '' || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP')) {
      continue;
    }
    if (excludeJambAssignmentId && cell.jambAssignmentId === excludeJambAssignmentId) {
      continue;
    }
    const tids = extractUniqueCellTeacherIds(cell);
    if (tids.includes(targetTid)) {
      conflictingClassIds.push(cId);
    }
  }

  return {
    busy: conflictingClassIds.length > 0,
    conflictingClassIds,
    conflictingClassNames: conflictingClassIds.map(id => resolveClassName(id, classes))
  };
}

export function findTimetableClashes(
  grid: TimetableGrid | null | undefined,
  classes?: Class[],
  teachers?: Teacher[],
  subjects?: Subject[]
): GridClashReport {
  const interclashes: GridClashDetail[] = [];
  const extraclashMultiTeacher: GridClashDetail[] = [];
  const extraclashMultiSubject: GridClashDetail[] = [];

  if (!grid || typeof grid !== 'object') {
    return {
      hasClashes: false,
      interclashes,
      extraclashMultiTeacher,
      extraclashMultiSubject,
      summaryMessages: []
    };
  }

  // teacherSlotUsage: tracks both distinct classIds and distinct logical assignment unitKeys.
  // Shared JAMB lessons carrying the same jambAssignmentId share a single unitKey so they do NOT self-clash.
  const teacherSlotUsage = new Map<
    string,
    Map<number, Map<number, { classIds: Set<string>; unitKeys: Set<string> }>>
  >();

  const recordTeacherSlot = (
    tid: string,
    day: number,
    period: number,
    classId: string,
    jambAssignmentId?: string
  ) => {
    let byDay = teacherSlotUsage.get(tid);
    if (!byDay) {
      byDay = new Map();
      teacherSlotUsage.set(tid, byDay);
    }
    let byPeriod = byDay.get(day);
    if (!byPeriod) {
      byPeriod = new Map();
      byDay.set(day, byPeriod);
    }
    let entry = byPeriod.get(period);
    if (!entry) {
      entry = { classIds: new Set(), unitKeys: new Set() };
      byPeriod.set(period, entry);
    }
    entry.classIds.add(classId);
    entry.unitKeys.add(jambAssignmentId ? `jamb:${jambAssignmentId}` : `class:${classId}`);
  };

  for (const classId of Object.keys(grid)) {
    if (classId === '_revisionId') continue;
    const daysObj = (grid as any)[classId];
    if (!daysObj || typeof daysObj !== 'object') continue;

    for (const dayKey of Object.keys(daysObj)) {
      const d = Number(dayKey);
      if (Number.isNaN(d)) continue;
      const periodsObj = daysObj[dayKey];
      if (!periodsObj || typeof periodsObj !== 'object') continue;

      for (const periodKey of Object.keys(periodsObj)) {
        const p = Number(periodKey);
        if (Number.isNaN(p)) continue;
        const cell = periodsObj[periodKey];
        if (!cell) continue;

        const dayLabel = DAYS[d] || `Day ${d + 1}`;
        const periodLabel = `P${p + 1}`;
        const classLabel = resolveClassName(classId, classes);

        if (hasCellMultipleSubjects(cell)) {
          const activeSubs = extractActiveCellSubjectIds(cell).map(sid => resolveSubjectName(sid, subjects));
          extraclashMultiSubject.push({
            kind: 'EXTRA_CLASH_MULTI_SUBJECT',
            classId,
            day: d,
            period: p,
            message: `Extraclash: Class ${classLabel} has multiple subjects (${activeSubs.join(', ')}) scheduled at the same time on ${dayLabel} ${periodLabel}.`
          });
        }

        const cellsToInspect = Array.isArray(cell) ? cell : [cell];
        const cellTeacherSet = new Set<string>();
        let activeLessonSubjectId = '';
        let isJambSlot = false;

        for (const item of cellsToInspect) {
          if (!item || typeof item !== 'object') continue;
          const sid = typeof item.subjectId === 'string' ? item.subjectId.trim() : '';
          if (!sid || sid === 'FREE' || sid === 'WORSHIP') continue;
          if (!activeLessonSubjectId) activeLessonSubjectId = sid;
          const jambId =
            typeof item.jambAssignmentId === 'string' && item.jambAssignmentId.trim()
              ? item.jambAssignmentId.trim()
              : undefined;
          if (item.isJamb || jambId) isJambSlot = true;

          const tids = extractUniqueCellTeacherIds(item);
          for (const tid of tids) {
            cellTeacherSet.add(tid);
            recordTeacherSlot(tid, d, p, classId, jambId);
          }
        }

        // JAMB lessons permit multiple co-teachers without an arbitrary max-teacher cap
        if (!isJambSlot) {
          const uniqueCellTeachers = Array.from(cellTeacherSet);
          const activeSubObj = activeLessonSubjectId
            ? subjects?.find(
                s =>
                  s.id === activeLessonSubjectId ||
                  s.code?.toUpperCase() === activeLessonSubjectId.toUpperCase() ||
                  s.name?.toUpperCase() === activeLessonSubjectId.toUpperCase()
              )
            : undefined;
          const maxTeachersForSlot = getMaxTeachersPerSubjectSlot(activeSubObj, activeLessonSubjectId);
          if (uniqueCellTeachers.length > maxTeachersForSlot) {
            const teacherNames = uniqueCellTeachers.map(tid => resolveTeacherName(tid, teachers));
            const subjectLabel = activeLessonSubjectId ? resolveSubjectName(activeLessonSubjectId, subjects) : 'Lesson';
            extraclashMultiTeacher.push({
              kind: 'EXTRA_CLASH_MULTI_TEACHER',
              classId,
              teacherIds: uniqueCellTeachers,
              day: d,
              period: p,
              message: `Extraclash: Class ${classLabel} has ${uniqueCellTeachers.length} teachers (${teacherNames.join(', ')}) scheduled simultaneously for ${subjectLabel} on ${dayLabel} ${periodLabel} (max ${maxTeachersForSlot}).`
            });
          }
        }
      }
    }
  }

  for (const [tid, byDay] of teacherSlotUsage.entries()) {
    for (const [d, byPeriod] of byDay.entries()) {
      for (const [p, entry] of byPeriod.entries()) {
        if (entry.unitKeys.size > 1) {
          const classIds = Array.from(entry.classIds);
          const classNames = classIds.map(cId => resolveClassName(cId, classes));
          const teacherName = resolveTeacherName(tid, teachers);
          const dayLabel = DAYS[d] || `Day ${d + 1}`;
          const periodLabel = `P${p + 1}`;
          interclashes.push({
            kind: 'INTER_CLASH',
            teacherId: tid,
            classIds,
            day: d,
            period: p,
            message: `Interclash: Teacher ${teacherName} is assigned to multiple classes simultaneously (${classNames.join(', ')}) on ${dayLabel} ${periodLabel}.`
          });
        }
      }
    }
  }

  const summaryMessages = [
    ...interclashes.map(c => c.message),
    ...extraclashMultiTeacher.map(c => c.message),
    ...extraclashMultiSubject.map(c => c.message)
  ];

  return {
    hasClashes: summaryMessages.length > 0,
    interclashes,
    extraclashMultiTeacher,
    extraclashMultiSubject,
    summaryMessages
  };
}

export function validateAutomatedSwap(
  grid: TimetableGrid | null | undefined,
  requestData: {
    targetClassId: string;
    targetDay: number;
    targetPeriod: number;
    offerClassId: string;
    offerDay: number;
    offerPeriod: number;
  } | undefined,
  classes?: Class[],
  teachers?: Teacher[],
  subjects?: Subject[]
): { valid: boolean; error?: string } {
  if (!grid || !requestData) {
    return { valid: false, error: 'Timetable or swap request data is unavailable.' };
  }

  const { targetClassId, targetDay, targetPeriod, offerClassId, offerDay, offerPeriod } = requestData;
  const targetCell = grid[targetClassId]?.[targetDay]?.[targetPeriod];
  const offerCell = grid[offerClassId]?.[offerDay]?.[offerPeriod];

  if (!targetCell || !offerCell) {
    return { valid: false, error: 'One or both timetable slots referenced by this swap no longer exist.' };
  }
  if (targetCell.subjectId === 'WORSHIP' || offerCell.subjectId === 'WORSHIP') {
    return { valid: false, error: 'Reserved Friday Worship slots cannot be swapped.' };
  }

  // Build a minimal virtual slice covering only the two affected (day, period) times across all classes
  const sliceGrid: TimetableGrid = {};
  for (const cId of Object.keys(grid)) {
    if (cId === '_revisionId') continue;
    sliceGrid[cId] = {};
    if (grid[cId]?.[targetDay]?.[targetPeriod] !== undefined) {
      if (!sliceGrid[cId][targetDay]) sliceGrid[cId][targetDay] = {};
      sliceGrid[cId][targetDay][targetPeriod] = grid[cId][targetDay][targetPeriod];
    }
    if (grid[cId]?.[offerDay]?.[offerPeriod] !== undefined) {
      if (!sliceGrid[cId][offerDay]) sliceGrid[cId][offerDay] = {};
      sliceGrid[cId][offerDay][offerPeriod] = grid[cId][offerDay][offerPeriod];
    }
  }

  if (!sliceGrid[targetClassId]) sliceGrid[targetClassId] = {};
  if (!sliceGrid[targetClassId][targetDay]) sliceGrid[targetClassId][targetDay] = {};
  sliceGrid[targetClassId][targetDay][targetPeriod] = { ...offerCell, classId: targetClassId };

  if (!sliceGrid[offerClassId]) sliceGrid[offerClassId] = {};
  if (!sliceGrid[offerClassId][offerDay]) sliceGrid[offerClassId][offerDay] = {};
  sliceGrid[offerClassId][offerDay][offerPeriod] = { ...targetCell, classId: offerClassId };

  const clashReport = findTimetableClashes(sliceGrid, classes, teachers, subjects);
  if (clashReport.hasClashes) {
    return {
      valid: false,
      error: `Swap blocked: ${clashReport.summaryMessages[0]}`
    };
  }

  return { valid: true };
}
