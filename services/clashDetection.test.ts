import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTeacherBusyAtSlot,
  findTimetableClashes,
  validateAutomatedSwap,
} from './clashDetection';
import { detectGridConflicts, validateTimetable } from './generator';
import { ConstraintSolver } from './constraint_solver';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Teacher, TimetableGrid } from '../types';

test('findTimetableClashes detects Interclash (teacher with 2+ classes at same time) including UUID hyphen IDs', () => {
  const uuidTeacherId = '11111111-2222-3333-4444-555555555555';
  const grid: TimetableGrid = {
    JS1A: {
      0: {
        2: { subjectId: 'math_jss', teacherId: uuidTeacherId, teacherIds: [uuidTeacherId] },
      },
    },
    JS1B: {
      0: {
        2: { subjectId: 'math_jss', teacherId: uuidTeacherId, teacherIds: [uuidTeacherId] },
      },
    },
  };

  const teachers: Teacher[] = [
    {
      id: uuidTeacherId,
      name: 'Mrs. Adeola',
      username: 'adeola',
      recoveryCode: '111111',
      subjectsTaught: ['math_jss'],
      assignedClasses: ['JS1A', 'JS1B'],
      availability: {},
      isCompleted: true,
    },
  ];

  const report = findTimetableClashes(grid, ALL_CLASSES, teachers, ALL_SUBJECTS);
  assert.equal(report.hasClashes, true);
  assert.equal(report.interclashes.length, 1);
  assert.equal(report.interclashes[0].day, 0);
  assert.equal(report.interclashes[0].period, 2);
  assert.equal(report.interclashes[0].teacherId, uuidTeacherId);
  assert.match(report.interclashes[0].message, /Mrs\. Adeola/);

  const conflicts = detectGridConflicts(grid, ALL_CLASSES, ALL_SUBJECTS, teachers);
  assert.ok(conflicts.some(c => c.category === 'INTER_CLASH' && c.day === 0 && c.period === 2));
});

test('findTimetableClashes & validateTimetable detect Extraclash (2+ teachers or 2+ subjects in one class slot)', () => {
  const grid: TimetableGrid = {
    SS1A1: {
      1: {
        0: {
          subjectId: 'fur_sci',
          teacherId: 't_1',
          teacherIds: ['t_1', 't_2'],
        },
        1: {
          subjectId: 'phy_sci',
          subjects: ['phy_sci', 'chem_sci'],
          teacherId: 't_3',
          teacherIds: ['t_3'],
        } as any,
      },
      4: {
        6: { subjectId: 'WORSHIP', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'] },
        7: { subjectId: 'WORSHIP', teacherId: 'SYSTEM', teacherIds: ['SYSTEM'] },
      },
    },
  };

  const report = findTimetableClashes(grid, ALL_CLASSES, [], ALL_SUBJECTS);
  assert.equal(report.hasClashes, true);
  assert.equal(report.extraclashMultiTeacher.length, 1);
  assert.equal(report.extraclashMultiSubject.length, 1);

  const conflicts = detectGridConflicts(grid, ALL_CLASSES, ALL_SUBJECTS);
  const extraConflicts = conflicts.filter(c => c.category === 'EXTRA_CLASH');
  assert.equal(extraConflicts.length, 2);

  const ss1a1 = ALL_CLASSES.filter(c => c.id === 'SS1A1');
  const ssSciSubs = ALL_SUBJECTS.filter(s => s.category === 'SSS_SCIENCE');
  const teachers: Teacher[] = [
    { id: 't_1', name: 'T1', username: 't1', recoveryCode: 'R1', subjectsTaught: ['fur_sci'], assignedClasses: ['SS1A1'], availability: {}, isCompleted: true },
    { id: 't_2', name: 'T2', username: 't2', recoveryCode: 'R2', subjectsTaught: ['fur_sci'], assignedClasses: ['SS1A1'], availability: {}, isCompleted: true },
    { id: 't_3', name: 'T3', username: 't3', recoveryCode: 'R3', subjectsTaught: ['phy_sci'], assignedClasses: ['SS1A1'], availability: {}, isCompleted: true },
  ];
  const validation = validateTimetable(grid, ss1a1, ssSciSubs, teachers, false);
  assert.equal(validation.valid, false);
  assert.ok(validation.errors.some(e => e.includes('Extraclash')));
});

test('checkTeacherBusyAtSlot & validateAutomatedSwap block clashing manual edits and swaps', () => {
  const grid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'math_jss', teacherId: 't_math', teacherIds: ['t_math'] },
        1: { subjectId: 'eng_jss', teacherId: 't_eng', teacherIds: ['t_eng'] },
      },
    },
    JS1B: {
      0: {
        0: { subjectId: 'civic_jss', teacherId: 't_civic', teacherIds: ['t_civic'] },
        1: { subjectId: 'math_jss', teacherId: 't_math', teacherIds: ['t_math'] },
      },
    },
  };

  // t_math is busy in JS1A at day 0, period 0 when trying to edit JS1B
  const busy = checkTeacherBusyAtSlot(grid, 't_math', 0, 0, 'JS1B', ALL_CLASSES);
  assert.equal(busy.busy, true);
  assert.deepEqual(busy.conflictingClassIds, ['JS1A']);

  // Editing the same slot in JS1A does not conflict with itself
  const selfOk = checkTeacherBusyAtSlot(grid, 't_math', 0, 0, 'JS1A', ALL_CLASSES);
  assert.equal(selfOk.busy, false);

  // Swapping JS1A P1 (t_math) with JS1A P2 (t_eng) puts t_math into P2 where t_math is ALREADY teaching JS1B -> must block!
  const clashingSwap = validateAutomatedSwap(grid, {
    targetClassId: 'JS1A',
    targetDay: 0,
    targetPeriod: 1,
    offerClassId: 'JS1A',
    offerDay: 0,
    offerPeriod: 0,
  });
  assert.equal(clashingSwap.valid, false);
  assert.match(clashingSwap.error || '', /Interclash/);
});

test('ConstraintSolver enforces 0 Interclash & 0 Extraclash even on PARALLEL_SUBJECTS and clashing manual locks', async () => {
  const parallelSub = ALL_SUBJECTS.find(s => s.id === 'fur_sci')!;
  const classes = ALL_CLASSES.filter(c => c.id === 'SS1A1' || c.id === 'SS1A2');
  const teachers: Teacher[] = [
    {
      id: 't_fur_1',
      name: 'Teacher Fur 1',
      username: 'fur1',
      recoveryCode: 'R1',
      subjectsTaught: ['fur_sci'],
      assignedClasses: ['SS1A1', 'SS1A2'],
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_fur_2',
      name: 'Teacher Fur 2',
      username: 'fur2',
      recoveryCode: 'R2',
      subjectsTaught: ['fur_sci'],
      assignedClasses: ['SS1A1', 'SS1A2'],
      availability: {},
      isCompleted: true,
    },
  ];

  // Attempt to inject BOTH a 2-teacher Extraclash lock and a cross-class Interclash lock
  const poisonedLocks: TimetableGrid = {
    SS1A1: {
      0: {
        0: {
          subjectId: 'fur_sci',
          teacherId: 't_fur_1',
          teacherIds: ['t_fur_1', 't_fur_2'],
          isManual: true,
          classId: 'SS1A1',
        },
      },
    },
    SS1A2: {
      0: {
        0: {
          subjectId: 'fur_sci',
          teacherId: 't_fur_1',
          teacherIds: ['t_fur_1'],
          isManual: true,
          classId: 'SS1A2',
        },
      },
    },
  };

  const solver = new ConstraintSolver(
    teachers,
    classes,
    [parallelSub],
    { goal: 'BALANCED', forceSinglePeriods: true, preserveManualEdits: true },
    poisonedLocks
  );
  const res = await solver.solve();
  const clashReport = findTimetableClashes(res.grid, classes, teachers, [parallelSub]);
  assert.equal(clashReport.interclashes.length, 0, clashReport.summaryMessages.join('; '));
  assert.equal(clashReport.extraclashMultiTeacher.length, 0, clashReport.summaryMessages.join('; '));
  assert.equal(clashReport.extraclashMultiSubject.length, 0, clashReport.summaryMessages.join('; '));
  assert.equal(clashReport.hasClashes, false);
});
