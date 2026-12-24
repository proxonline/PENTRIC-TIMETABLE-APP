import test from 'node:test';
import assert from 'node:assert/strict';
import { bindTeacherToTimetableGrid } from './teacherAutoBind';
import { buildTeacherScheduleSummary } from './teacherDashboardUtils';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Availability, Teacher, TimetableGrid } from '../types';

function makeTeacher(overrides: Partial<Teacher> = {}): Teacher {
  return {
    id: 'tch_new_1',
    name: 'Dr. Chidi Okafor',
    username: 'cokafor',
    recoveryCode: 'ABC123',
    subjectsTaught: ['phy_sci'],
    assignedClasses: ['SS1A1', 'SS1A2'],
    availability: {},
    isApproved: true,
    approvalStatus: 'APPROVED',
    isCompleted: true,
    ...overrides,
  };
}

test('bindTeacherToTimetableGrid binds unassigned matching slots on a published grid without double-booking', () => {
  const publishedGrid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
        1: { subjectId: 'math_sci', teacherId: '', teacherIds: [] },
      },
      1: {
        2: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
      },
    },
    SS1A2: {
      0: {
        // Same (day 0, period 0) as SS1A1 Physics -> must NOT double-book!
        0: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
        // Different slot (day 0, period 3) -> should claim cleanly!
        3: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
      },
    },
  };

  const teacher = makeTeacher();
  const res = bindTeacherToTimetableGrid({
    teacher,
    grid: publishedGrid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
  });

  assert.equal(res.updated, true);
  assert.equal(res.boundSlotsCount, 3);
  assert.deepEqual(res.claimedClasses, ['SS1A1', 'SS1A2']);

  // SS1A1 slots claimed
  assert.equal(res.grid.SS1A1[0][0]?.teacherId, 'tch_new_1');
  assert.deepEqual(res.grid.SS1A1[0][0]?.teacherIds, ['tch_new_1']);
  assert.equal(res.grid.SS1A1[1][2]?.teacherId, 'tch_new_1');
  // Unrelated subject left unassigned
  assert.equal(res.grid.SS1A1[0][1]?.teacherId, '');

  // Clash check: SS1A2[0][0] stays unassigned because SS1A1[0][0] already claimed d=0,p=0
  assert.equal(res.grid.SS1A2[0][0]?.teacherId, '');
  // SS1A2[0][3] claimed cleanly
  assert.equal(res.grid.SS1A2[0][3]?.teacherId, 'tch_new_1');

  // Personal dashboard summary immediately populates from the bound published timetable
  const summary = buildTeacherScheduleSummary({
    teacher,
    grid: res.grid,
    configuredSubjects: ALL_SUBJECTS,
    configuredClasses: ALL_CLASSES,
  });
  assert.equal(summary.totalPeriods, 3);
  assert.equal(summary.dailyBreakdown[0], 2);
  assert.equal(summary.dailyBreakdown[1], 1);
});

test('bindTeacherToTimetableGrid respects UNAVAILABLE periods and per-class classSubjects map', () => {
  const publishedGrid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'math_jss', teacherId: '', teacherIds: [] },
        1: { subjectId: 'math_jss', teacherId: '', teacherIds: [] },
      },
    },
    SS1A1: {
      0: {
        2: { subjectId: 'math_sci', teacherId: '', teacherIds: [] },
        3: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
      },
    },
  };

  // Teacher teaches Math only in JS1A, and Physics only in SS1A1, and is UNAVAILABLE at Mon P1 (0, 0)
  const teacher = makeTeacher({
    assignedClasses: ['JS1A', 'SS1A1'],
    subjectsTaught: ['math_jss', 'phy_sci'],
    classSubjects: {
      JS1A: ['math_jss'],
      SS1A1: ['phy_sci'],
    },
    availability: {
      0: { 0: Availability.UNAVAILABLE },
    },
  });

  const res = bindTeacherToTimetableGrid({
    teacher,
    grid: publishedGrid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
  });

  assert.equal(res.updated, true);
  assert.equal(res.boundSlotsCount, 2);
  // Unavailable slot skipped
  assert.equal(res.grid.JS1A[0][0]?.teacherId, '');
  // Available matching JS1A Math claimed
  assert.equal(res.grid.JS1A[0][1]?.teacherId, 'tch_new_1');
  // SS1A1 Math NOT claimed because classSubjects['SS1A1'] only has phy_sci
  assert.equal(res.grid.SS1A1[0][2]?.teacherId, '');
  // SS1A1 Physics claimed
  assert.equal(res.grid.SS1A1[0][3]?.teacherId, 'tch_new_1');
});

test('bindTeacherToTimetableGrid protects occupied single-teacher slots from Extraclash while claiming unassigned slots', () => {
  const publishedGrid: TimetableGrid = {
    SS1A1: {
      2: {
        0: { subjectId: 'phy_sci', teacherId: 'other_teacher', teacherIds: ['other_teacher'] },
        1: { subjectId: 'chem_sci', teacherId: 'other_teacher', teacherIds: ['other_teacher'] },
        2: { subjectId: 'chem_sci', teacherId: '', teacherIds: [] },
      },
    },
  };

  const teacher = makeTeacher({
    assignedClasses: ['SS1A1'],
    subjectsTaught: ['phy_sci', 'chem_sci'],
  });

  const res = bindTeacherToTimetableGrid({
    teacher,
    grid: publishedGrid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
  });

  assert.equal(res.updated, true);
  assert.equal(res.boundSlotsCount, 1);
  // Occupied Physics slot keeps existing teacher exclusively
  assert.equal(res.grid.SS1A1[2][0]?.teacherId, 'other_teacher');
  assert.deepEqual(res.grid.SS1A1[2][0]?.teacherIds, ['other_teacher']);
  // Occupied Chemistry slot ALSO keeps existing teacher exclusively (prevents 2-teacher Extraclash)
  assert.equal(res.grid.SS1A1[2][1]?.teacherId, 'other_teacher');
  assert.deepEqual(res.grid.SS1A1[2][1]?.teacherIds, ['other_teacher']);
  // Unassigned Chemistry slot is cleanly claimed by the new teacher
  assert.equal(res.grid.SS1A1[2][2]?.teacherId, 'tch_new_1');
  assert.deepEqual(res.grid.SS1A1[2][2]?.teacherIds, ['tch_new_1']);
});

test('bindTeacherToTimetableGrid skips unapproved or incomplete teachers', () => {
  const publishedGrid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'phy_sci', teacherId: '', teacherIds: [] },
      },
    },
  };

  const pendingTeacher = makeTeacher({ isApproved: false, approvalStatus: 'PENDING' });
  const incompleteTeacher = makeTeacher({ isCompleted: false });

  assert.equal(bindTeacherToTimetableGrid({ teacher: pendingTeacher, grid: publishedGrid }).updated, false);
  assert.equal(bindTeacherToTimetableGrid({ teacher: incompleteTeacher, grid: publishedGrid }).updated, false);
});

test('bindTeacherToTimetableGrid claims manual TBD (SYSTEM) subject slots while leaving WORSHIP and FREE untouched', () => {
  const manualGrid: TimetableGrid = {
    JS1B: {
      0: {
        0: { subjectId: 'math_jss', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS1B' },
        1: { subjectId: 'WORSHIP', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS1B' },
        2: { subjectId: 'FREE', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS1B' },
      },
      1: {
        0: { subjectId: 'math_jss', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS1B' },
      },
    },
  };

  const teacher = makeTeacher({
    id: 'tch_math_1',
    name: 'Mr. Adewale',
    assignedClasses: ['JS1B'],
    subjectsTaught: ['math_jss'],
    classSubjects: { JS1B: ['math_jss'] },
  });

  const res = bindTeacherToTimetableGrid({
    teacher,
    grid: manualGrid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
  });

  assert.equal(res.updated, true);
  assert.equal(res.boundSlotsCount, 2);
  // SYSTEM replaced cleanly with real teacher ID
  assert.equal(res.grid.JS1B[0][0]?.teacherId, 'tch_math_1');
  assert.deepEqual(res.grid.JS1B[0][0]?.teacherIds, ['tch_math_1']);
  assert.equal(res.grid.JS1B[1][0]?.teacherId, 'tch_math_1');
  assert.deepEqual(res.grid.JS1B[1][0]?.teacherIds, ['tch_math_1']);
  // WORSHIP and FREE stay SYSTEM untouched
  assert.equal(res.grid.JS1B[0][1]?.teacherId, 'SYSTEM');
  assert.equal(res.grid.JS1B[0][2]?.teacherId, 'SYSTEM');

  const summary = buildTeacherScheduleSummary({
    teacher,
    grid: res.grid,
    configuredSubjects: ALL_SUBJECTS,
    configuredClasses: ALL_CLASSES,
  });
  assert.equal(summary.totalPeriods, 2);
});

test('bindTeacherToTimetableGrid unbinds removed classes/subjects even on manual/locked cells while keeping cell subject, co-teachers, FREE, WORSHIP, and JAMB intact', () => {
  const grid: TimetableGrid = {
    // Removed class with manual locked cell -> teacher MUST be detached, subject/room/lock kept
    SS1A1: {
      0: {
        1: { subjectId: 'chem_sci', teacherId: 'tch_u1', teacherIds: ['tch_u1'], teacherName: 'Oyalowo Uthman', roomId: 'lab1', isManual: true } as any,
        6: { subjectId: 'WORSHIP', teacherId: 'tch_u1', teacherIds: ['tch_u1'], isManual: true } as any,
      },
    },
    // Removed class with co-teacher -> only tch_u1 removed, co-teacher preserved
    SS1A3: {
      1: {
        6: { subjectId: 'fur_sci', teacherId: 'tch_u1', teacherIds: ['tch_u1', 'tch_jimmy'], teacherName: 'Oyalowo Uthman / Jimmy', isManual: true } as any,
      },
    },
    // Kept class: kept subject stays, unchecked subject detached, newly picked open slot at freed Mon P2 binds cleanly
    SS3A1: {
      0: {
        1: { subjectId: 'dgt_sci', teacherId: '', teacherIds: [] },
      },
      1: {
        6: { subjectId: 'fur_sci', teacherId: 'tch_u1', teacherIds: ['tch_u1'], teacherName: 'Oyalowo Uthman', isManual: true } as any,
        7: { subjectId: 'chem_sci', teacherId: 'tch_u1', teacherIds: ['tch_u1'], teacherName: 'Oyalowo Uthman', isManual: true } as any,
      },
      2: {
        0: { subjectId: 'math_sci', teacherId: 'tch_u1', teacherIds: ['tch_u1'], isJamb: true } as any,
      },
    },
  };

  const teacher = makeTeacher({
    id: 'tch_u1',
    name: 'Oyalowo Uthman',
    assignedClasses: ['SS3A1'],
    subjectsTaught: ['fur_sci', 'dgt_sci'],
    classSubjects: { SS3A1: ['fur_sci', 'dgt_sci'] },
    isCompleted: true,
  });

  const res = bindTeacherToTimetableGrid({
    teacher,
    grid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
    unbindRemovedSlots: true,
    allTeachers: [
      { id: 'tch_u1', name: 'Oyalowo Uthman' },
      { id: 'tch_jimmy', name: 'Jimmy' },
    ],
  });

  assert.equal(res.updated, true);
  assert.equal(res.unboundSlotsCount, 3); // SS1A1 chem, SS1A3 fur_sci, SS3A1 chem
  assert.equal(res.boundSlotsCount, 1); // SS3A1 Mon P2 dgt_sci (freed from SS1A1 Mon P2!)

  // SS1A1 manual cell detached, subject/room/lock preserved
  assert.equal(res.grid.SS1A1[0][1]?.teacherId, '');
  assert.deepEqual(res.grid.SS1A1[0][1]?.teacherIds, []);
  assert.equal((res.grid.SS1A1[0][1] as any)?.teacherName, 'Unassigned');
  assert.equal(res.grid.SS1A1[0][1]?.subjectId, 'chem_sci');
  assert.equal(res.grid.SS1A1[0][1]?.roomId, 'lab1');
  assert.equal(res.grid.SS1A1[0][1]?.isManual, true);

  // WORSHIP untouched
  assert.equal(res.grid.SS1A1[0][6]?.teacherId, 'tch_u1');

  // Co-teacher preserved in SS1A3
  assert.equal(res.grid.SS1A3[1][6]?.teacherId, 'tch_jimmy');
  assert.deepEqual(res.grid.SS1A3[1][6]?.teacherIds, ['tch_jimmy']);
  assert.equal((res.grid.SS1A3[1][6] as any)?.teacherName, 'Jimmy');

  // Freed Mon P2 slot immediately bound to SS3A1 DGT
  assert.equal(res.grid.SS3A1[0][1]?.teacherId, 'tch_u1');
  assert.deepEqual(res.grid.SS3A1[0][1]?.teacherIds, ['tch_u1']);

  // Kept subject in SS3A1 remains bound
  assert.equal(res.grid.SS3A1[1][6]?.teacherId, 'tch_u1');
  // Unchecked subject in SS3A1 detached
  assert.equal(res.grid.SS3A1[1][7]?.teacherId, '');
  // JAMB slot untouched
  assert.equal(res.grid.SS3A1[2][0]?.teacherId, 'tch_u1');
});

test('bindTeacherToTimetableGrid unbinds all regular slots when teacher explicitly clears all classes with requireNonEmptyClasses=false', () => {
  const grid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'phy_sci', teacherId: 'tch_clear', teacherIds: ['tch_clear'], isManual: true },
      },
    },
  };

  const clearedTeacher = makeTeacher({
    id: 'tch_clear',
    assignedClasses: [],
    subjectsTaught: [],
    classSubjects: {},
    isCompleted: true,
  });

  // Safety default leaves slots untouched if classes unexpectedly empty
  const safeRes = bindTeacherToTimetableGrid({
    teacher: clearedTeacher,
    grid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
    unbindRemovedSlots: true,
    requireNonEmptyClasses: true,
  });
  assert.equal(safeRes.updated, false);
  assert.equal(safeRes.grid.SS1A1[0][0]?.teacherId, 'tch_clear');

  // Explicit profile save clears them cleanly
  const explicitRes = bindTeacherToTimetableGrid({
    teacher: clearedTeacher,
    grid,
    subjects: ALL_SUBJECTS,
    classes: ALL_CLASSES,
    unbindRemovedSlots: true,
    requireNonEmptyClasses: false,
  });
  assert.equal(explicitRes.updated, true);
  assert.equal(explicitRes.unboundSlotsCount, 1);
  assert.equal(explicitRes.grid.SS1A1[0][0]?.teacherId, '');
});

