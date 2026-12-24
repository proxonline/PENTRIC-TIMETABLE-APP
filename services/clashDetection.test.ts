import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTeacherBusyAtSlot,
  findTimetableClashes,
  validateAutomatedSwap,
} from './clashDetection';
import { detectGridConflicts, validateTimetable } from './generator';
import { ConstraintSolver } from './constraint_solver';
import { bindTeacherToTimetableGrid } from './teacherAutoBind';
import { applyManualSlotPlacement, evaluateManualPlacement } from './manualPlacement';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Subject, Teacher, TimetableGrid } from '../types';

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
          subjectId: 'math_sci',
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
    { id: 't_1', name: 'T1', username: 't1', recoveryCode: 'R1', subjectsTaught: ['math_sci'], assignedClasses: ['SS1A1'], availability: {}, isCompleted: true },
    { id: 't_2', name: 'T2', username: 't2', recoveryCode: 'R2', subjectsTaught: ['math_sci'], assignedClasses: ['SS1A1'], availability: {}, isCompleted: true },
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

test('ConstraintSolver enforces 0 Interclash & 0 Extraclash even on single-teacher subjects and clashing manual locks', async () => {
  const parallelSub = ALL_SUBJECTS.find(s => s.id === 'phy_sci')!;
  const classes = ALL_CLASSES.filter(c => c.id === 'SS1A1' || c.id === 'SS1A2');
  const teachers: Teacher[] = [
    {
      id: 't_fur_1',
      name: 'Teacher Fur 1',
      username: 'fur1',
      recoveryCode: 'R1',
      subjectsTaught: ['phy_sci'],
      assignedClasses: ['SS1A1', 'SS1A2'],
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_fur_2',
      name: 'Teacher Fur 2',
      username: 'fur2',
      recoveryCode: 'R2',
      subjectsTaught: ['phy_sci'],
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
          subjectId: 'phy_sci',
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
          subjectId: 'phy_sci',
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

test('Dual-teacher IRS / CRS slots allow 2 co-teachers cleanly while blocking 3rd teacher and enforcing Interclash', () => {
  const customIrsCrs: Subject = {
    id: 'irs_crs_custom',
    name: 'IRS / CRS',
    code: 'REL',
    category: 'JSS',
    level: 'JUNIOR',
    stream: 'ALL',
    isCore: true,
    defaultPeriodCount: 2,
    allowCoTeaching: true,
    maxTeachers: 2,
  };
  const catalog = [...ALL_SUBJECTS, customIrsCrs];
  const teachers: Teacher[] = [
    {
      id: 't_irs',
      name: 'Mallam Ibrahim',
      username: 'ibrahim',
      recoveryCode: 'R1',
      subjectsTaught: ['rel_jss', 'irs_crs_custom'],
      assignedClasses: ['JS1A', 'JS1B'],
      classSubjects: { JS1A: ['rel_jss', 'irs_crs_custom'], JS1B: ['irs_crs_custom'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_crs',
      name: 'Pastor Grace',
      username: 'grace',
      recoveryCode: 'R2',
      subjectsTaught: ['rel_jss', 'irs_crs_custom'],
      assignedClasses: ['JS1A', 'JS1B'],
      classSubjects: { JS1A: ['rel_jss', 'irs_crs_custom'], JS1B: ['irs_crs_custom'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_extra',
      name: 'Extra Religious Teacher',
      username: 'extra_rel',
      recoveryCode: 'R3',
      subjectsTaught: ['rel_jss'],
      assignedClasses: ['JS1A'],
      availability: {},
      isCompleted: true,
    },
  ];

  // 1. Both IRS & CRS co-teachers in JS1A (built-in rel_jss & custom irs_crs_custom) -> 0 clashes!
  const validDualGrid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'rel_jss', teacherId: 't_irs', teacherIds: ['t_irs', 't_crs'] },
        1: { subjectId: 'irs_crs_custom', teacherId: 't_irs', teacherIds: ['t_irs', 't_crs'] },
      },
    },
  };
  const validReport = findTimetableClashes(validDualGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(validReport.hasClashes, false, validReport.summaryMessages.join('; '));

  // 2. Adding a 3rd teacher triggers EXTRA_CLASH_MULTI_TEACHER
  const overbookedGrid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'irs_crs_custom', teacherId: 't_irs', teacherIds: ['t_irs', 't_crs', 't_extra'] },
      },
    },
  };
  const overbookedReport = findTimetableClashes(overbookedGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(overbookedReport.hasClashes, true);
  assert.equal(overbookedReport.extraclashMultiTeacher.length, 1);

  // 3. Co-teacher double-booked in another class at the same period triggers INTER_CLASH
  const interclashGrid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'irs_crs_custom', teacherId: 't_irs', teacherIds: ['t_irs', 't_crs'] },
      },
    },
    JS1B: {
      0: {
        0: { subjectId: 'irs_crs_custom', teacherId: 't_crs', teacherIds: ['t_crs'] },
      },
    },
  };
  const interclashReport = findTimetableClashes(interclashGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(interclashReport.hasClashes, true);
  assert.equal(interclashReport.interclashes.length, 1);
  assert.equal(interclashReport.interclashes[0].teacherId, 't_crs');

  // 4. teacherAutoBind binds 2nd IRS / CRS co-teacher onto single-teacher slot, skips standard single-teacher slots
  const singleSlotGrid: TimetableGrid = {
    JS1A: {
      0: {
        2: { subjectId: 'irs_crs_custom', teacherId: 't_irs', teacherIds: ['t_irs'] },
        3: { subjectId: 'math_jss', teacherId: 't_irs', teacherIds: ['t_irs'] },
      },
    },
  };
  const autoBindRes = bindTeacherToTimetableGrid({
    grid: singleSlotGrid,
    teacher: {
      id: 't_crs',
      name: 'Pastor Grace',
      subjectsTaught: ['irs_crs_custom', 'math_jss'],
      assignedClasses: ['JS1A'],
      classSubjects: { JS1A: ['irs_crs_custom', 'math_jss'] },
    },
    classes: ALL_CLASSES,
    subjects: catalog,
  });
  assert.equal(autoBindRes.updated, true);
  assert.equal(autoBindRes.boundSlotsCount, 1);
  assert.deepEqual(autoBindRes.grid.JS1A[0][2].teacherIds, ['t_irs', 't_crs']);
  assert.deepEqual(autoBindRes.grid.JS1A[0][3].teacherIds, ['t_irs']);

  // 5. manualPlacement evaluates & applies both primary and co-teacher cleanly
  const js1a = ALL_CLASSES.filter(c => c.id === 'JS1A');
  const evalClean = evaluateManualPlacement({
    grid: {},
    classId: 'JS1A',
    day: 1,
    period: 0,
    subjectId: 'irs_crs_custom',
    teacherId: 't_irs',
    coTeacherId: 't_crs',
    classes: js1a,
    teachers,
    subjects: catalog,
    rooms: [],
    periodsPerDay: 8,
  });
  assert.equal(evalClean.hasCritical, false);

  const placedGrid = applyManualSlotPlacement({}, {
    classId: 'JS1A',
    day: 1,
    period: 0,
    subjectId: 'irs_crs_custom',
    teacherId: 't_irs',
    coTeacherId: 't_crs',
    classes: js1a,
    periodsPerDay: 8,
  });
  assert.deepEqual(placedGrid.JS1A[1][0]?.teacherIds, ['t_irs', 't_crs']);
});

test('Dual-teacher Agric / FM slots allow 2 co-teachers cleanly while blocking 3rd teacher and keeping standalone subjects at 1', () => {
  const customAgricFm: Subject = {
    id: 'agric_fm_custom',
    name: 'Agric / FM',
    code: 'AF',
    category: 'SSS_SCIENCE',
    level: 'SENIOR',
    stream: 'SCIENCE',
    isCore: false,
    defaultPeriodCount: 4,
  };
  const standaloneAgric: Subject = {
    id: 'agric_solo',
    name: 'Agricultural Science',
    code: 'AGR',
    category: 'SSS_SCIENCE',
    level: 'SENIOR',
    stream: 'SCIENCE',
    isCore: false,
    defaultPeriodCount: 3,
  };
  const standaloneFm: Subject = {
    id: 'fm_solo',
    name: 'Further Mathematics',
    code: 'FM',
    category: 'SSS_SCIENCE',
    level: 'SENIOR',
    stream: 'SCIENCE',
    isCore: false,
    defaultPeriodCount: 3,
  };
  const catalog = [...ALL_SUBJECTS, customAgricFm, standaloneAgric, standaloneFm];
  const teachers: Teacher[] = [
    {
      id: 't_agric',
      name: 'Mr. Bello',
      username: 'bello',
      recoveryCode: 'R1',
      subjectsTaught: ['fur_sci', 'agric_fm_custom', 'agric_solo'],
      assignedClasses: ['SS1A1', 'SS1A2'],
      classSubjects: { SS1A1: ['fur_sci', 'agric_fm_custom', 'agric_solo'], SS1A2: ['agric_fm_custom'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_fm',
      name: 'Mrs. Okafor',
      username: 'okafor',
      recoveryCode: 'R2',
      subjectsTaught: ['fur_sci', 'agric_fm_custom', 'fm_solo'],
      assignedClasses: ['SS1A1', 'SS1A2'],
      classSubjects: { SS1A1: ['fur_sci', 'agric_fm_custom', 'fm_solo'], SS1A2: ['agric_fm_custom'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_third',
      name: 'Third Teacher',
      username: 'third',
      recoveryCode: 'R3',
      subjectsTaught: ['fur_sci', 'agric_fm_custom'],
      assignedClasses: ['SS1A1'],
      availability: {},
      isCompleted: true,
    },
  ];

  // Built-in fur_sci & custom "Agric / FM" allow 2 teachers with 0 clashes
  const validDualGrid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'fur_sci', teacherId: 't_agric', teacherIds: ['t_agric', 't_fm'] },
        1: { subjectId: 'agric_fm_custom', teacherId: 't_agric', teacherIds: ['t_agric', 't_fm'] },
      },
    },
  };
  assert.equal(findTimetableClashes(validDualGrid, ALL_CLASSES, teachers, catalog).hasClashes, false);

  // 3 teachers on Agric / FM triggers EXTRA_CLASH_MULTI_TEACHER
  const overbookedGrid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'agric_fm_custom', teacherId: 't_agric', teacherIds: ['t_agric', 't_fm', 't_third'] },
      },
    },
  };
  const overbooked = findTimetableClashes(overbookedGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(overbooked.extraclashMultiTeacher.length, 1);

  // Standalone Agricultural Science or Further Mathematics stays single-teacher only
  const soloGrid: TimetableGrid = {
    SS1A1: {
      0: {
        0: { subjectId: 'agric_solo', teacherId: 't_agric', teacherIds: ['t_agric', 't_fm'] },
        1: { subjectId: 'fm_solo', teacherId: 't_agric', teacherIds: ['t_agric', 't_fm'] },
      },
    },
  };
  const soloReport = findTimetableClashes(soloGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(soloReport.extraclashMultiTeacher.length, 2);

  // teacherAutoBind binds 2nd co-teacher to Agric / FM while skipping standalone Agric
  const bindRes = bindTeacherToTimetableGrid({
    grid: {
      SS1A1: {
        0: {
          2: { subjectId: 'agric_fm_custom', teacherId: 't_agric', teacherIds: ['t_agric'] },
          3: { subjectId: 'agric_solo', teacherId: 't_agric', teacherIds: ['t_agric'] },
        },
      },
    },
    teacher: {
      id: 't_fm',
      name: 'Mrs. Okafor',
      subjectsTaught: ['agric_fm_custom', 'agric_solo'],
      assignedClasses: ['SS1A1'],
      classSubjects: { SS1A1: ['agric_fm_custom', 'agric_solo'] },
    },
    classes: ALL_CLASSES,
    subjects: catalog,
  });
  assert.equal(bindRes.updated, true);
  assert.equal(bindRes.boundSlotsCount, 1);
  assert.deepEqual(bindRes.grid.SS1A1[0][2].teacherIds, ['t_agric', 't_fm']);
  assert.deepEqual(bindRes.grid.SS1A1[0][3].teacherIds, ['t_agric']);
});

test('Slash subjects allow multiple teachers per class (MKT/YOR=2, LITE/ACCT=2, IRS/CRS/COMM=3) without clash', () => {
  const mktYor: Subject = {
    id: 'mkt_yor',
    name: 'MKT/YOR',
    code: 'MKT/YOR',
    category: 'SSS_BC',
    level: 'SENIOR',
    stream: 'BC',
    isCore: true,
    defaultPeriodCount: 2,
    periodsPerWeek: 2,
  };
  const liteAcct: Subject = {
    id: 'lite_acct',
    name: 'LITE/ACCT',
    code: 'LITE/ACCT',
    category: 'SSS_BC',
    level: 'SENIOR',
    stream: 'BC',
    isCore: true,
    defaultPeriodCount: 3,
    periodsPerWeek: 3,
  };
  const irsCrsComm: Subject = {
    id: 'irs_crs_comm',
    name: 'IRS/CRS/COMM',
    code: 'IRS/CRS/COMM',
    category: 'SSS_BC',
    level: 'SENIOR',
    stream: 'BC',
    isCore: true,
    defaultPeriodCount: 4,
    periodsPerWeek: 4,
    // Even if a stale maxTeachers: 2 exists, slash count detects 3 teachers.
    maxTeachers: 2,
  };
  const catalog = [...ALL_SUBJECTS, mktYor, liteAcct, irsCrsComm];
  const teachers: Teacher[] = [
    {
      id: 't1',
      name: 'Teacher One',
      username: 't1',
      recoveryCode: 'R1',
      subjectsTaught: ['mkt_yor', 'lite_acct', 'irs_crs_comm'],
      assignedClasses: ['SS1BC', 'SS2BC'],
      classSubjects: { SS1BC: ['mkt_yor', 'lite_acct', 'irs_crs_comm'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't2',
      name: 'Teacher Two',
      username: 't2',
      recoveryCode: 'R2',
      subjectsTaught: ['mkt_yor', 'lite_acct', 'irs_crs_comm'],
      assignedClasses: ['SS1BC'],
      classSubjects: { SS1BC: ['mkt_yor', 'lite_acct', 'irs_crs_comm'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't3',
      name: 'Teacher Three',
      username: 't3',
      recoveryCode: 'R3',
      subjectsTaught: ['mkt_yor', 'lite_acct', 'irs_crs_comm'],
      assignedClasses: ['SS1BC'],
      classSubjects: { SS1BC: ['mkt_yor', 'lite_acct', 'irs_crs_comm'] },
      availability: {},
      isCompleted: true,
    },
    {
      id: 't4',
      name: 'Teacher Four',
      username: 't4',
      recoveryCode: 'R4',
      subjectsTaught: ['irs_crs_comm'],
      assignedClasses: ['SS1BC'],
      classSubjects: { SS1BC: ['irs_crs_comm'] },
      availability: {},
      isCompleted: true,
    },
  ];

  // Valid: MKT/YOR (2), LITE/ACCT (2), IRS/CRS/COMM (3) -> 0 clashes!
  const validGrid: TimetableGrid = {
    SS1BC: {
      0: {
        0: { subjectId: 'mkt_yor', teacherId: 't1', teacherIds: ['t1', 't2'] },
        1: { subjectId: 'lite_acct', teacherId: 't1', teacherIds: ['t1', 't2'] },
        2: { subjectId: 'irs_crs_comm', teacherId: 't1', teacherIds: ['t1', 't2', 't3'] },
      },
    },
  };
  assert.equal(findTimetableClashes(validGrid, ALL_CLASSES, teachers, catalog).hasClashes, false);

  // Overbooked: 3 on MKT/YOR, 3 on LITE/ACCT, 4 on IRS/CRS/COMM -> 3 extraclash errors!
  const overbookedGrid: TimetableGrid = {
    SS1BC: {
      0: {
        0: { subjectId: 'mkt_yor', teacherId: 't1', teacherIds: ['t1', 't2', 't3'] },
        1: { subjectId: 'lite_acct', teacherId: 't1', teacherIds: ['t1', 't2', 't3'] },
        2: { subjectId: 'irs_crs_comm', teacherId: 't1', teacherIds: ['t1', 't2', 't3', 't4'] },
      },
    },
  };
  const overRes = findTimetableClashes(overbookedGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(overRes.extraclashMultiTeacher.length, 3);

  // Interclash still strictly enforced when a co-teacher is busy in another class at same period!
  const interClashGrid: TimetableGrid = {
    SS1BC: {
      0: {
        2: { subjectId: 'irs_crs_comm', teacherId: 't1', teacherIds: ['t1', 't2', 't3'] },
      },
    },
    SS2BC: {
      0: {
        2: { subjectId: 'mkt_yor', teacherId: 't3', teacherIds: ['t3'] },
      },
    },
  };
  const interRes = findTimetableClashes(interClashGrid, ALL_CLASSES, teachers, catalog);
  assert.equal(interRes.interclashes.length, 1);

  // teacherAutoBind allows 3rd teacher onto IRS/CRS/COMM while skipping 3rd on MKT/YOR
  const bindRes = bindTeacherToTimetableGrid({
    grid: {
      SS1BC: {
        0: {
          0: { subjectId: 'mkt_yor', teacherId: 't1', teacherIds: ['t1', 't2'] },
          2: { subjectId: 'irs_crs_comm', teacherId: 't1', teacherIds: ['t1', 't2'] },
        },
      },
    },
    teacher: teachers[2],
    classes: ALL_CLASSES,
    subjects: catalog,
  });
  assert.equal(bindRes.updated, true);
  assert.equal(bindRes.boundSlotsCount, 1);
  assert.deepEqual(bindRes.grid.SS1BC[0][0].teacherIds, ['t1', 't2']);
  assert.deepEqual(bindRes.grid.SS1BC[0][2].teacherIds, ['t1', 't2', 't3']);

  // manualPlacement evaluates 3 co-teachers on IRS/CRS/COMM cleanly
  const evalRes = evaluateManualPlacement({
    grid: {},
    classId: 'SS1BC',
    day: 0,
    period: 2,
    subjectId: 'irs_crs_comm',
    teacherId: 't1',
    teacherIds: ['t1', 't2', 't3'],
    classes: ALL_CLASSES,
    teachers,
    subjects: catalog,
  });
  assert.equal(evalRes.hasCritical, false);
});
