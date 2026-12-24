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

test('buildConflictAnalyticsData ignores unimportant same-day repeat warnings and reports zero clashes', () => {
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
  assert.equal(summary.totalWarnings, 0);
  assert.equal(summary.totalIssues, 0);
  assert.equal(summary.allItems.length, 0);
});

test('buildConflictAnalyticsData provides plain-English teacher, class, subject, room, and free-period details', () => {
  const grid: TimetableGrid = {
    JS1A: {
      2: {
        3: { subjectId: 'math_jss', teacherId: 't1', teacherIds: ['t1'], roomId: 'r1', classId: 'JS1A' }
      }
    },
    JS1B: {
      2: {
        3: { subjectId: 'eng_jss', teacherId: 't1', teacherIds: ['t1'], roomId: 'r2', classId: 'JS1B' }
      }
    }
  };
  const rooms = [
    { id: 'r1', name: 'Block A Room 1', type: 'CLASSROOM' as const, capacity: 40 },
    { id: 'r2', name: 'Block B Room 3', type: 'CLASSROOM' as const, capacity: 40 }
  ];

  const summary = buildConflictAnalyticsData(grid, ALL_CLASSES.slice(0, 4), sampleTeachers, ALL_SUBJECTS, rooms);
  const ic = summary.allItems.find(i => i.category === 'INTER_CLASH');
  assert.ok(ic);
  assert.equal(ic.kindLabel, 'Teacher Double-Booked');
  assert.equal(ic.occurrences.length, 2);
  assert.equal(ic.occurrences[0].teacherName, 'Mr. Adeyemi');
  assert.equal(ic.occurrences[0].roomName, 'Block A Room 1');
  assert.equal(ic.occurrences[1].roomName, 'Block B Room 3');
  assert.match(ic.plainSummary, /Mr\. Adeyemi is scheduled in 2 classes/i);
  assert.ok(ic.freePeriodsSameDay.includes('P1'));
  assert.ok(!ic.freePeriodsSameDay.includes('P4'));
  assert.ok(ic.howToFix.length > 0);
});

test('buildConflictAnalyticsData detects clashes between bound slots and open declared-subject slots without duplicating bound clashes', () => {
  const teachers: Teacher[] = [
    {
      id: 't_ab',
      name: 'Abdulmalik',
      username: 'abdul',
      recoveryCode: 'R3',
      subjectsTaught: ['math_jss', 'eng_jss'],
      assignedClasses: ['JS1A', 'JS1B'],
      classSubjects: {
        JS1A: ['math_jss'],
        JS1B: ['eng_jss'],
      },
      availability: {},
      isCompleted: true,
      isApproved: true,
      approvalStatus: 'APPROVED',
    },
  ];

  const grid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'math_jss', teacherId: 't_ab', teacherIds: ['t_ab'], classId: 'JS1A' },
        // Bound clash on Mon P2 (also bound in JS1B Mon P2) -> must appear only ONCE
        1: { subjectId: 'math_jss', teacherId: 't_ab', teacherIds: ['t_ab'], classId: 'JS1A' },
      },
    },
    JS1B: {
      0: {
        // Open unassigned slot matching t_ab's classSubjects['JS1B'] at Mon P1 -> clash-blocked by auto-bind!
        0: { subjectId: 'eng_jss', teacherId: '', teacherIds: [], classId: 'JS1B' },
        1: { subjectId: 'eng_jss', teacherId: 't_ab', teacherIds: ['t_ab'], classId: 'JS1B' },
      },
    },
  };

  const summary = buildConflictAnalyticsData(grid, ALL_CLASSES.slice(0, 4), teachers, ALL_SUBJECTS);
  assert.equal(summary.totalInterclashes, 2);
  assert.equal(summary.totalCritical, 2);
  assert.equal(summary.matrix[0][0].interclashCount, 1);
  assert.equal(summary.matrix[0][1].interclashCount, 1);

  const declaredClash = summary.allItems.find(i => i.day === 0 && i.period === 0);
  assert.ok(declaredClash);
  assert.equal(declaredClash.kindLabel, 'Teacher Schedule Clash');
  assert.match(declaredClash.plainSummary, /Abdulmalik has a clash across 2 classes/i);
  assert.ok(declaredClash.occurrences.some(o => o.classId === 'JS1A' && o.teacherName === 'Abdulmalik'));
  assert.ok(declaredClash.occurrences.some(o => o.classId === 'JS1B' && /declared/i.test(o.teacherName || '')));
  assert.ok(declaredClash.freePeriodsSameDay.includes('P3'));
});


