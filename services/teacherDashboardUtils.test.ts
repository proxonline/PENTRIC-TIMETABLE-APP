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
