import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Class, Subject, Teacher, TimetableCell, TimetableGrid } from '../types';
import { getMaxTeachersPerSubjectSlot, isSubjectEligibleForClass, isTeacherQualifiedForSubject } from './curriculum_eligibility';

export interface AutoBindResult {
  updated: boolean;
  grid: TimetableGrid;
  boundSlotsCount: number;
  unboundSlotsCount: number;
  claimedClasses: string[];
}

export interface UnbindStaleResult {
  updated: boolean;
  grid: TimetableGrid;
  unboundSlotsCount: number;
  detachedClasses: string[];
}

function buildMergedSubjects(configuredSubjects?: Subject[]): Subject[] {
  const byId = new Map<string, Subject>();
  for (const s of ALL_SUBJECTS) {
    if (s?.id) byId.set(s.id, s);
  }
  if (Array.isArray(configuredSubjects)) {
    for (const s of configuredSubjects) {
      if (s?.id) byId.set(s.id, s);
    }
  }
  return Array.from(byId.values());
}

function buildMergedClasses(configuredClasses?: Class[]): Class[] {
  const byId = new Map<string, Class>();
  for (const c of ALL_CLASSES) {
    if (c?.id) byId.set(c.id, c);
  }
  if (Array.isArray(configuredClasses)) {
    for (const c of configuredClasses) {
      if (c?.id) byId.set(c.id, c);
    }
  }
  return Array.from(byId.values());
}

function findSubjectForCell(
  cell: TimetableCell,
  subjectCatalog: Subject[]
): Subject | undefined {
  const subId = (cell.subjectId || '').trim();
  const subName = ((cell as any).subjectName || '').trim();
  const lowerId = subId.toLowerCase();
  const lowerName = subName.toLowerCase();

  return (
    subjectCatalog.find(s => s.id === subId) ||
    subjectCatalog.find(s => s.id.toLowerCase() === lowerId) ||
    subjectCatalog.find(s => (s.code || '').toLowerCase() === lowerId) ||
    (lowerName ? subjectCatalog.find(s => s.name.toLowerCase() === lowerName) : undefined) ||
    subjectCatalog.find(s => s.name.toLowerCase() === lowerId)
  );
}

function matchesSubjectTokens(
  tokens: string[],
  cellSubjectId: string,
  resolvedSubject?: Subject
): boolean {
  if (!Array.isArray(tokens) || tokens.length === 0) return false;

  const targetIds = new Set<string>();
  const targetNamesAndCodes = new Set<string>();

  if (cellSubjectId) {
    targetIds.add(cellSubjectId.trim().toUpperCase());
  }
  if (resolvedSubject) {
    if (resolvedSubject.id) targetIds.add(resolvedSubject.id.trim().toUpperCase());
    if (resolvedSubject.code) targetNamesAndCodes.add(resolvedSubject.code.trim().toUpperCase());
    if (resolvedSubject.name) targetNamesAndCodes.add(resolvedSubject.name.trim().toUpperCase());
  }

  return tokens.some(tok => {
    if (!tok || typeof tok !== 'string') return false;
    const clean = tok.trim().toUpperCase();
    return targetIds.has(clean) || targetNamesAndCodes.has(clean);
  });
}

function isPlaceholderTeacherId(id?: string): boolean {
  if (!id) return true;
  const clean = id.trim().toLowerCase();
  return clean === '' || clean === 'unassigned' || clean === 'none' || clean === 'null' || clean === 'system';
}

function extractAssignedTeacherIds(cell: TimetableCell): string[] {
  const result: string[] = [];
  if (!isPlaceholderTeacherId(cell.teacherId)) {
    result.push(cell.teacherId.trim());
  }
  if (Array.isArray(cell.teacherIds)) {
    for (const id of cell.teacherIds) {
      if (!isPlaceholderTeacherId(id) && !result.includes(id.trim())) {
        result.push(id.trim());
      }
    }
  }
  return result;
}

function rebuildTeacherNameAfterRemoval(
  remainingIds: string[],
  existingName: unknown,
  removedTeacherName: string | undefined,
  allTeachers?: Array<{ id: string; name?: string }>
): string {
  if (remainingIds.length === 0) return 'Unassigned';
  if (Array.isArray(allTeachers) && allTeachers.length > 0) {
    const names = remainingIds
      .map(id => allTeachers.find(t => t && t.id === id)?.name?.trim())
      .filter((n): n is string => Boolean(n));
    if (names.length > 0) return names.join(' / ');
  }
  if (typeof existingName === 'string' && existingName.trim()) {
    const removedLower = (removedTeacherName || '').trim().toLowerCase();
    const parts = existingName
      .split(/\s*\/\s*|\s*&\s*/)
      .map(p => p.trim())
      .filter(p => p && (!removedLower || p.toLowerCase() !== removedLower));
    if (parts.length > 0) return parts.join(' / ');
  }
  return remainingIds.join(' / ');
}

function getTeacherAllowedClassSet(teacher: Partial<Teacher>): Set<string> {
  const assignedClasses = Array.isArray(teacher.assignedClasses) ? teacher.assignedClasses : [];
  const classSubjectsMap =
    teacher.classSubjects && typeof teacher.classSubjects === 'object' ? teacher.classSubjects : undefined;
  const classSubjectKeys = classSubjectsMap
    ? Object.keys(classSubjectsMap).filter(k => Array.isArray(classSubjectsMap[k]) && classSubjectsMap[k].length > 0)
    : [];
  return new Set<string>([...assignedClasses, ...classSubjectKeys]);
}

function isTeacherStillAssignedToCell(
  teacher: Partial<Teacher>,
  classId: string,
  cell: TimetableCell,
  allowedClassSet: Set<string>,
  resolvedSubject?: Subject
): boolean {
  if (!allowedClassSet.has(classId)) return false;
  const classSubjectsMap =
    teacher.classSubjects && typeof teacher.classSubjects === 'object' ? teacher.classSubjects : undefined;
  const classSpecificTokens = classSubjectsMap?.[classId];
  if (Array.isArray(classSpecificTokens) && classSpecificTokens.length > 0) {
    return matchesSubjectTokens(classSpecificTokens, cell.subjectId, resolvedSubject);
  }
  if (resolvedSubject) {
    return isTeacherQualifiedForSubject(teacher as Teacher, resolvedSubject);
  }
  return matchesSubjectTokens(teacher.subjectsTaught || [], cell.subjectId, undefined);
}

/**
 * Detaches a completed teacher from any regular timetable slots whose class or subject
 * is no longer in their teaching portfolio (including manually placed / locked cells).
 * Always preserves the cell's subject, room, manual lock flag, and any co-teachers.
 * Never touches FREE, WORSHIP, or JAMB lessons.
 */
export function unbindStaleTeacherSlotsFromGrid(params: {
  teacher: Partial<Teacher> & { id: string; name?: string; approvalStatus?: string; isDisabled?: boolean; status?: string };
  grid: TimetableGrid | null | undefined;
  subjects?: Subject[];
  classes?: Class[];
  allTeachers?: Array<{ id: string; name?: string }>;
  requireNonEmptyClasses?: boolean;
}): UnbindStaleResult {
  const { teacher, grid, subjects, classes, allTeachers, requireNonEmptyClasses = true } = params;

  if (!grid || typeof grid !== 'object' || Object.keys(grid).length === 0) {
    return { updated: false, grid: (grid || {}) as TimetableGrid, unboundSlotsCount: 0, detachedClasses: [] };
  }

  if (
    !teacher ||
    !teacher.id ||
    teacher.isCompleted !== true ||
    !Array.isArray(teacher.assignedClasses)
  ) {
    return { updated: false, grid, unboundSlotsCount: 0, detachedClasses: [] };
  }

  const allowedClassSet = getTeacherAllowedClassSet(teacher);
  if (requireNonEmptyClasses && allowedClassSet.size === 0) {
    return { updated: false, grid, unboundSlotsCount: 0, detachedClasses: [] };
  }

  const subjectCatalog = buildMergedSubjects(subjects);
  let nextGrid: TimetableGrid | null = null;
  let unboundSlotsCount = 0;
  const detachedClasses = new Set<string>();

  for (const classId of Object.keys(grid)) {
    if (classId === '_revisionId') continue;
    const days = grid[classId];
    if (!days || typeof days !== 'object') continue;

    for (const dStr of Object.keys(days)) {
      const d = Number(dStr);
      if (Number.isNaN(d)) continue;
      const periods = days[d];
      if (!periods || typeof periods !== 'object') continue;

      for (const pStr of Object.keys(periods)) {
        const p = Number(pStr);
        if (Number.isNaN(p)) continue;
        const cell = periods[p];
        if (!cell || !cell.subjectId) continue;
        if (cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP' || cell.isJamb === true) continue;

        const existingIds = extractAssignedTeacherIds(cell);
        if (!existingIds.includes(teacher.id)) continue;

        const resolvedSubject = findSubjectForCell(cell, subjectCatalog);
        if (isTeacherStillAssignedToCell(teacher, classId, cell, allowedClassSet, resolvedSubject)) {
          continue;
        }

        if (!nextGrid) {
          nextGrid = JSON.parse(JSON.stringify(grid)) as TimetableGrid;
        }
        const targetCell = nextGrid[classId]?.[d]?.[p];
        if (!targetCell) continue;

        const remainingIds = existingIds.filter(id => id !== teacher.id);
        targetCell.teacherIds = remainingIds;
        targetCell.teacherId = remainingIds[0] || '';
        (targetCell as any).teacherName = rebuildTeacherNameAfterRemoval(
          remainingIds,
          (targetCell as any).teacherName,
          teacher.name,
          allTeachers
        );

        detachedClasses.add(classId);
        unboundSlotsCount += 1;
      }
    }
  }

  return {
    updated: unboundSlotsCount > 0,
    grid: nextGrid || grid,
    unboundSlotsCount,
    detachedClasses: Array.from(detachedClasses)
  };
}

/**
 * Pure, clash-free auto-binder that claims unassigned matching slots
 * on an already-published or draft timetable grid when a teacher signs up, gets approved, or logs in,
 * without regenerating a new timetable batch.
 * Strictly enforces zero Interclash and zero Extraclash (never assigns 2+ teachers to one class slot).
 */
export function bindTeacherToTimetableGrid(params: {
  teacher: Partial<Teacher> & { id: string; name?: string; approvalStatus?: string; isDisabled?: boolean; status?: string };
  grid: TimetableGrid | null | undefined;
  subjects?: Subject[];
  classes?: Class[];
  unbindRemovedSlots?: boolean;
  requireNonEmptyClasses?: boolean;
  allTeachers?: Array<{ id: string; name?: string }>;
}): AutoBindResult {
  const {
    teacher,
    grid,
    subjects,
    classes,
    unbindRemovedSlots = false,
    requireNonEmptyClasses = true,
    allTeachers
  } = params;

  if (!grid || typeof grid !== 'object' || Object.keys(grid).length === 0) {
    return {
      updated: false,
      grid: (grid || {}) as TimetableGrid,
      boundSlotsCount: 0,
      unboundSlotsCount: 0,
      claimedClasses: []
    };
  }

  if (
    !teacher ||
    !teacher.id ||
    teacher.isApproved === false ||
    teacher.approvalStatus === 'PENDING' ||
    teacher.approvalStatus === 'REJECTED' ||
    teacher.isDisabled === true ||
    teacher.status === 'DISABLED' ||
    teacher.isCompleted === false
  ) {
    return { updated: false, grid, boundSlotsCount: 0, unboundSlotsCount: 0, claimedClasses: [] };
  }

  let workingGrid: TimetableGrid = grid;
  let unboundSlotsCount = 0;

  if (unbindRemovedSlots) {
    const unbindRes = unbindStaleTeacherSlotsFromGrid({
      teacher,
      grid: workingGrid,
      subjects,
      classes,
      allTeachers,
      requireNonEmptyClasses
    });
    if (unbindRes.updated) {
      workingGrid = unbindRes.grid;
      unboundSlotsCount = unbindRes.unboundSlotsCount;
    }
  }

  const classSubjectsMap = teacher.classSubjects && typeof teacher.classSubjects === 'object' ? teacher.classSubjects : undefined;
  const classSubjectKeys = classSubjectsMap ? Object.keys(classSubjectsMap).filter(k => (classSubjectsMap[k]?.length || 0) > 0) : [];
  const allowedClassSet = getTeacherAllowedClassSet(teacher);

  const hasSubjects =
    (Array.isArray(teacher.subjectsTaught) && teacher.subjectsTaught.length > 0) ||
    classSubjectKeys.length > 0;

  if (!hasSubjects || allowedClassSet.size === 0) {
    return {
      updated: unboundSlotsCount > 0,
      grid: workingGrid,
      boundSlotsCount: 0,
      unboundSlotsCount,
      claimedClasses: []
    };
  }

  const subjectCatalog = buildMergedSubjects(subjects);
  const classCatalog = buildMergedClasses(classes);

  // 1. Pre-scan all classes in the existing grid to know which (day, period) slots
  // this teacher already teaches so we NEVER introduce double-bookings.
  const occupiedSlots = new Set<string>();
  for (const cId of Object.keys(workingGrid)) {
    if (cId === '_revisionId') continue;
    const days = workingGrid[cId];
    if (!days || typeof days !== 'object') continue;
    for (const dStr of Object.keys(days)) {
      const d = Number(dStr);
      if (Number.isNaN(d)) continue;
      const periods = days[d];
      if (!periods || typeof periods !== 'object') continue;
      for (const pStr of Object.keys(periods)) {
        const p = Number(pStr);
        if (Number.isNaN(p)) continue;
        const cell = periods[p];
        if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
        const assignedIds = extractAssignedTeacherIds(cell);
        if (assignedIds.includes(teacher.id)) {
          occupiedSlots.add(`${d}:${p}`);
        }
      }
    }
  }

  // Clone lazily: copy grid only if we actually bind at least one cell
  let nextGrid: TimetableGrid | null = null;
  let boundSlotsCount = 0;
  const claimedClasses = new Set<string>();

  const candidateClassIds = Object.keys(workingGrid)
    .filter(cId => cId !== '_revisionId' && allowedClassSet.has(cId))
    .sort((a, b) => a.localeCompare(b));

  for (const classId of candidateClassIds) {
    const classObj = classCatalog.find(c => c.id === classId);
    const days = workingGrid[classId];
    if (!days || typeof days !== 'object') continue;

    const dayIndices = Object.keys(days)
      .map(Number)
      .filter(n => !Number.isNaN(n))
      .sort((a, b) => a - b);

    for (const d of dayIndices) {
      const periods = days[d];
      if (!periods || typeof periods !== 'object') continue;

      const periodIndices = Object.keys(periods)
        .map(Number)
        .filter(n => !Number.isNaN(n))
        .sort((a, b) => a - b);

      for (const p of periodIndices) {
        const cell = periods[p];
        if (!cell || !cell.subjectId) continue;
        if (cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP' || cell.isJamb === true) continue;

        // Respect teacher unavailability
        if (teacher.availability?.[d]?.[p] === 'UNAVAILABLE') continue;

        // Never double-book the teacher at the same (day, period) across different classes
        if (occupiedSlots.has(`${d}:${p}`)) continue;

        const resolvedSubject = findSubjectForCell(cell, subjectCatalog);

        // Enforce curriculum stream eligibility (e.g. Science vs BC) if class/subject metadata exists
        if (classObj && resolvedSubject && !isSubjectEligibleForClass(resolvedSubject, classObj, true)) {
          continue;
        }

        // Check per-class subject selection if provided, otherwise fall back to overall subjectsTaught
        const classSpecificTokens = classSubjectsMap?.[classId];
        let isQualified = false;
        if (Array.isArray(classSpecificTokens) && classSpecificTokens.length > 0) {
          isQualified = matchesSubjectTokens(classSpecificTokens, cell.subjectId, resolvedSubject);
        } else if (resolvedSubject) {
          isQualified = isTeacherQualifiedForSubject(teacher as Teacher, resolvedSubject);
        } else {
          isQualified = matchesSubjectTokens(teacher.subjectsTaught || [], cell.subjectId, undefined);
        }

        if (!isQualified) continue;

        const existingIds = extractAssignedTeacherIds(cell);
        if (existingIds.includes(teacher.id)) continue;

        const maxTeachersForSlot = getMaxTeachersPerSubjectSlot(resolvedSubject, cell.subjectId);
        // Enforce single-teacher cap on standard subjects and 2-teacher co-teaching cap on IRS/CRS
        if (existingIds.length >= maxTeachersForSlot) continue;

        if (!nextGrid) {
          nextGrid = JSON.parse(JSON.stringify(workingGrid)) as TimetableGrid;
        }

        const targetCell = nextGrid[classId]?.[d]?.[p];
        if (!targetCell) continue;

        const nextTeacherIds = [...existingIds, teacher.id];
        targetCell.teacherIds = nextTeacherIds;
        targetCell.teacherId = nextTeacherIds[0];
        if (teacher.name) {
          const existingName = typeof (targetCell as any).teacherName === 'string' ? (targetCell as any).teacherName.trim() : '';
          (targetCell as any).teacherName = existingIds.length > 0 && existingName
            ? `${existingName} / ${teacher.name}`
            : teacher.name;
        }

        occupiedSlots.add(`${d}:${p}`);
        claimedClasses.add(classId);
        boundSlotsCount += 1;
      }
    }
  }

  return {
    updated: boundSlotsCount > 0 || unboundSlotsCount > 0,
    grid: nextGrid || workingGrid,
    boundSlotsCount,
    unboundSlotsCount,
    claimedClasses: Array.from(claimedClasses)
  };
}
