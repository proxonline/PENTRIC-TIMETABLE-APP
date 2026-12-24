import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPersonalTeacherTimetable, buildTeacherScheduleSummary } from './teacherDashboardUtils';
import { Class, Subject, Teacher, TimetableGrid } from '../types';

const sampleClasses: Class[] = [
  { id: 'c_js1a', name: 'JSS 1A', category: 'JUNIOR', level: 'JUNIOR', stream: 'GENERAL' },
  { id: 'c_js2b', name: 'JSS 2B', category: 'JUNIOR', level: 'JUNIOR', stream: 'GENERAL' },
];

const sampleSubjects: Subject[] = [
  { id: 'MATH', name: 'Mathematics', code: 'MTH', category: 'JUNIOR', level: 'JUNIOR', isCore: true, defaultPeriodCount: 5 },
  { id: 'ENG', name: 'English Studies', code: 'ENG', category: 'JUNIOR', level: 'JUNIOR', isCore: true, defaultPeriodCount: 5 },
];

const sampleTeachers: Teacher[] = [
  {
    id: 't1',
    name: 'Ada Lovelace',
    username: 'ada',
    recoveryCode: '111111',
    subjectsTaught: ['MATH'],
    assignedClasses: ['c_js1a', 'c_js2b'],
    availability: {},
    isCompleted: true,
  },
  {
    id: 't2',
    name: 'Alan Turing',
    username: 'alan',
    recoveryCode: '222222',
    subjectsTaught: ['ENG'],
    assignedClasses: ['c_js1a'],
    availability: {},
    isCompleted: true,
  },
];

test('buildPersonalTeacherTimetable flags exact slot on interclash across two classes', () => {
  const grid: TimetableGrid = {
    c_js1a: {
      0: {
        1: { subjectId: 'MATH', teacherId: 't1', classId: 'c_js1a' },
      },
    },
    c_js2b: {
      0: {
        1: { subjectId: 'MATH', teacherId: 't1', classId: 'c_js2b' },
      },
    },
  };

  const result = buildPersonalTeacherTimetable({
    teacherId: 't1',
    grid,
    configuredClasses: sampleClasses,
    configuredSubjects: sampleSubjects,
    allTeachers: sampleTeachers,
  });

  const clashedSlot = result.personalDayGrid[0][1];
  assert.ok(clashedSlot);
  assert.deepEqual(clashedSlot._clashTypes, ['INTER_CLASH']);
  assert.equal(clashedSlot._displayClass, 'JSS 1A + JSS 2B');
  assert.equal(clashedSlot._interclashClasses?.length, 2);
  assert.equal(result.clashes.length, 1);
  assert.match(result.clashes[0].messages[0], /Interclash/i);
  assert.match(result.clashes[0].messages[0], /JSS 1A/);
  assert.match(result.clashes[0].messages[0], /JSS 2B/);
});

test('buildPersonalTeacherTimetable flags exact slot on extraclash (multi-teacher & multi-subject)', () => {
  const grid: TimetableGrid = {
    c_js1a: {
      1: {
        // Multi-teacher extraclash
        2: { subjectId: 'MATH', teacherId: 't1', teacherIds: ['t1', 't2'], classId: 'c_js1a' },
        // Multi-subject array extraclash where t1 is teaching Mathematics
        3: ([
          { subjectId: 'MATH', teacherId: 't1', classId: 'c_js1a' },
          { subjectId: 'ENG', teacherId: 't2', classId: 'c_js1a' },
        ] as unknown) as any,
      },
    },
  };

  const result = buildPersonalTeacherTimetable({
    teacherId: 't1',
    grid,
    configuredClasses: sampleClasses,
    configuredSubjects: sampleSubjects,
    allTeachers: sampleTeachers,
  });

  const multiTeacherCell = result.personalDayGrid[1][2];
  assert.ok(multiTeacherCell);
  assert.ok(multiTeacherCell._clashTypes?.includes('EXTRA_CLASH_MULTI_TEACHER'));
  assert.ok((multiTeacherCell._clashMessages?.length || 0) >= 1);

  const multiSubjectCell = result.personalDayGrid[1][3];
  assert.ok(multiSubjectCell);
  assert.ok(multiSubjectCell._clashTypes?.includes('EXTRA_CLASH_MULTI_SUBJECT'));
  assert.ok((multiSubjectCell._clashMessages?.length || 0) >= 1);
  assert.equal(result.clashes.length, 2);
});

test('buildTeacherScheduleSummary propagates clash markers into Today Agenda items', () => {
  const grid: TimetableGrid = {
    c_js1a: {
      0: {
        0: { subjectId: 'MATH', teacherId: 't1', classId: 'c_js1a' },
      },
    },
    c_js2b: {
      0: {
        0: { subjectId: 'ENG', teacherId: 't1', classId: 'c_js2b' },
      },
    },
  };

  // Monday
  const monday = new Date('2026-06-01T09:00:00');
  const summary = buildTeacherScheduleSummary({
    teacher: sampleTeachers[0],
    grid,
    configuredClasses: sampleClasses,
    configuredSubjects: sampleSubjects,
    allTeachers: sampleTeachers,
    currentDate: monday,
  });

  assert.equal(summary.clashes.length, 1);
  assert.equal(summary.todayAgenda.length, 1);
  assert.deepEqual(summary.todayAgenda[0].clashTypes, ['INTER_CLASH']);
  assert.match(summary.todayAgenda[0].subjectName, /Mathematics \/ English Studies/);
  assert.equal(summary.todayAgenda[0].className, 'JSS 1A + JSS 2B');
});

test('buildPersonalTeacherTimetable surfaces clash-blocked and open declared slots without claiming another teacher slot', () => {
  const teacher: Teacher = {
    id: 't1',
    name: 'Ada Lovelace',
    username: 'ada',
    recoveryCode: '111111',
    subjectsTaught: ['MATH', 'ENG'],
    assignedClasses: ['c_js1a', 'c_js2b'],
    classSubjects: {
      c_js1a: ['MATH'],
      c_js2b: ['ENG'],
    },
    availability: {},
    isCompleted: true,
  };

  const grid: TimetableGrid = {
    c_js1a: {
      0: {
        // Bound to t1
        0: { subjectId: 'MATH', teacherId: 't1', teacherIds: ['t1'], classId: 'c_js1a' },
      },
    },
    c_js2b: {
      0: {
        // Unassigned ENG at the same Mon P1 slot -> skipped by auto-bind due to clash, must STILL appear as a clash!
        0: { subjectId: 'ENG', teacherId: '', teacherIds: [], classId: 'c_js2b' },
        // Unassigned ENG at Mon P2 -> must appear as pending unbound slot
        1: { subjectId: 'ENG', teacherId: '', teacherIds: [], classId: 'c_js2b' },
        // Owned by t2 -> must NOT be claimed onto t1's timetable
        2: { subjectId: 'ENG', teacherId: 't2', teacherIds: ['t2'], classId: 'c_js2b' },
      },
    },
  };

  const result = buildPersonalTeacherTimetable({
    teacherId: 't1',
    teacher,
    grid,
    configuredClasses: sampleClasses,
    configuredSubjects: sampleSubjects,
    allTeachers: sampleTeachers,
  });

  // Bound period count stays 1, while both unlinked periods are surfaced
  assert.equal(result.totalPeriods, 1);
  assert.equal(result.unlinkedPeriodsCount, 2);
  assert.equal(result.unlinkedClashCount, 1);

  // Mon P1 shows BOTH clashing subjects with bound slot kept primary
  const clashCell = result.personalDayGrid[0][0];
  assert.ok(clashCell);
  assert.equal(clashCell._realClassId, 'c_js1a');
  assert.deepEqual(clashCell._clashTypes, ['INTER_CLASH']);
  assert.equal(clashCell._interclashClasses?.length, 2);
  assert.equal(clashCell._displaySubject, 'Mathematics / English Studies');
  assert.equal(clashCell._displayClass, 'JSS 1A + JSS 2B');

  // Mon P2 shows the pending unbound slot cleanly
  const unboundCell = result.personalDayGrid[0][1];
  assert.ok(unboundCell);
  assert.equal(unboundCell._isUnbound, true);
  assert.equal(unboundCell.subjectId, 'ENG');

  // Mon P3 is owned by t2 and must remain hidden from t1
  assert.equal(result.personalDayGrid[0][2], null);
});

