import test from 'node:test';
import assert from 'node:assert/strict';
import { buildConflictAnalyticsData } from './conflictAnalytics';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Teacher, TimetableGrid } from '../types';

const sampleTeachers: Teacher[] = [
  {
    id: 't1',
    name: 'Mr. Adeyemi',
    username: 'adeyemi',
    recoveryCode: 'R1',
    subjectsTaught: ['math_jss'],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: {},
    isCompleted: true,
    isApproved: true,
    approvalStatus: 'APPROVED'
  },
  {
    id: 't2',
    name: 'Ms. Okonkwo',
    username: 'okonkwo',
    recoveryCode: 'R2',
    subjectsTaught: ['eng_jss'],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: {},
    isCompleted: true,
    isApproved: true,
    approvalStatus: 'APPROVED'
  }
];

test('buildConflictAnalyticsData handles null/empty timetable cleanly', () => {
  const summary = buildConflictAnalyticsData(null, ALL_CLASSES.slice(0, 4), [], ALL_SUBJECTS);
  assert.equal(summary.hasGrid, false);
  assert.equal(summary.totalCritical, 0);
  assert.equal(summary.totalActiveLessons, 0);
  assert.equal(summary.matrix.length, 5);
  assert.equal(summary.matrix[0].length, 8);
});

test('buildConflictAnalyticsData reports zero clashes on a valid schedule', () => {
  const grid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'math_jss', teacherId: 't1', teacherIds: ['t1'], classId: 'JS1A' },
        1: { subjectId: 'eng_jss', teacherId: 't2', teacherIds: ['t2'], classId: 'JS1A' }
      }
    },
    JS1B: {
      0: {
        0: { subjectId: 'eng_jss', teacherId: 't2', teacherIds: ['t2'], classId: 'JS1B' },
        1: { subjectId: 'math_jss', teacherId: 't1', teacherIds: ['t1'], classId: 'JS1B' }
      }
    }
  };

  const summary = buildConflictAnalyticsData(grid, ALL_CLASSES.slice(0, 4), sampleTeachers, ALL_SUBJECTS);
  assert.equal(summary.hasGrid, true);
  assert.equal(summary.totalCritical, 0);
  assert.equal(summary.totalInterclashes, 0);
  assert.equal(summary.totalExtraclashes, 0);
  assert.equal(summary.totalActiveLessons, 4);
});

test('buildConflictAnalyticsData maps Interclashes and Extraclashes to exact (day, period) heatmap buckets', () => {
  const grid: TimetableGrid = {
    JS1A: {
      2: {
        3: { subjectId: 'math_jss', teacherId: 't1', teacherIds: ['t1'], classId: 'JS1A' }
      },
      3: {
        1: { subjectId: 'eng_jss', teacherId: 't1', teacherIds: ['t1', 't2'], classId: 'JS1A' }
      }
    },
    JS1B: {
      2: {
        3: { subjectId: 'math_jss', teacherId: 't1', teacherIds: ['t1'], classId: 'JS1B' }
      },
      1: {
        0: { subjectId: 'math_jss', subjectIds: ['math_jss', 'eng_jss'], teacherId: 't2', teacherIds: ['t2'], classId: 'JS1B' } as any
      }
    }
  };

  const summary = buildConflictAnalyticsData(grid, ALL_CLASSES.slice(0, 4), sampleTeachers, ALL_SUBJECTS);
  assert.equal(summary.totalInterclashes, 1);
  assert.equal(summary.matrix[2][3].interclashCount, 1);
  assert.equal(summary.byDay[2].interclash, 1);
  assert.equal(summary.byPeriod[3].interclash, 1);

  assert.equal(summary.totalExtraclashTeachers, 1);
  assert.equal(summary.matrix[3][1].extraclashTeacherCount, 1);

  assert.equal(summary.totalExtraclashSubjects, 1);
  assert.equal(summary.matrix[1][0].extraclashSubjectCount, 1);
});

test('buildConflictAnalyticsData enriches same-day repeat warnings with subject name, periods, and zero critical clashes', () => {
  const grid: TimetableGrid = {
    JS3A: {
      1: {
        1: { subjectId: 'math_jss', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS3A' },
        6: { subjectId: 'math_jss', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'], classId: 'JS3A' },
      },
    },
  };

  const summary = buildConflictAnalyticsData(grid, ALL_CLASSES, [], ALL_SUBJECTS);
  assert.equal(summary.totalCritical, 0);
  assert.equal(summary.totalInterclashes, 0);
  assert.equal(summary.totalExtraclashes, 0);
  assert.equal(summary.totalRoomClashes, 0);
  assert.equal(summary.totalWarnings, 1);

  const warningItem = summary.allItems[0];
  assert.equal(warningItem.severity, 'WARNING');
  assert.equal(warningItem.category, 'BALANCE');
  assert.deepEqual(warningItem.subjectNames, ['Mathematics']);
  assert.match(warningItem.message, /Mathematics appears 2× on Tuesday/i);
  assert.match(warningItem.message, /P2, P7/);
  assert.match(warningItem.message, /not a teacher clash/i);
});

