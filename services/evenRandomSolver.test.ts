import test from 'node:test';
import assert from 'node:assert/strict';
import { generateTimetable, validateTimetable } from './generator';
import { EvenRandomSolver } from './even_random_solver';
import { ConstraintSolver } from './constraint_solver';
import { findTimetableClashes } from './clashDetection';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Teacher } from '../types';

function makeJssTeachers(): Teacher[] {
  const jssSubs = ALL_SUBJECTS.filter(s => s.category === 'JSS');
  return jssSubs.map((sub, i) => ({
    id: `t_jss_${i}`,
    name: `Teacher ${sub.name}`,
    username: `teacher_${i}`,
    recoveryCode: `RC${i}`,
    subjectsTaught: [sub.id],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: {},
    isCompleted: true,
  }));
}

test('Brain 2 (EvenRandomSolver) completes 100% curriculum with 0 Interclash/Extraclash and spreads cores across morning & afternoon', async () => {
  const classes = ALL_CLASSES.filter(c => c.id === 'JS1A' || c.id === 'JS1B');
  const jssSubs = ALL_SUBJECTS.filter(s => s.category === 'JSS').slice(0, 6);
  const teachers = makeJssTeachers();

  const result = await generateTimetable(
    teachers,
    classes,
    jssSubs,
    'BALANCED',
    () => {},
    { goal: 'BALANCED', forceSinglePeriods: true, preserveManualEdits: false, distributionMode: 'EVEN_RANDOM' }
  );

  assert.equal(result.success, true);
  assert.equal(result.reasoningReport?.distributionMode, 'EVEN_RANDOM');
  assert.equal(result.reasoningReport?.completionRate, 100);

  const clashes = findTimetableClashes(result.timetable, classes, teachers, jssSubs);
  assert.equal(clashes.hasClashes, false, clashes.summaryMessages.join('; '));

  const validation = validateTimetable(result.timetable, classes, jssSubs, teachers, false);
  assert.equal(validation.valid, true, validation.errors.join('; '));
  assert.equal(validation.allClassesComplete, true);

  // Verify core subjects (e.g., Math / English) are NOT trapped exclusively in P1-P4 morning slots
  let coreAfternoonSlots = 0;
  let coreMorningSlots = 0;
  for (const c of classes) {
    for (let d = 0; d < 5; d++) {
      for (let p = 0; p < 8; p++) {
        const cell = result.timetable[c.id]?.[d]?.[p];
        if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
        const sub = jssSubs.find(s => s.id === cell.subjectId);
        if (sub?.isCore) {
          if (p >= 4) coreAfternoonSlots++;
          else coreMorningSlots++;
        }
      }
    }
  }
  assert.ok(coreMorningSlots > 0, 'Expected core lessons in morning slots too');
  assert.ok(coreAfternoonSlots > 0, 'Expected EvenRandomSolver to distribute core lessons into midday/afternoon slots');
});

test('Brain 1 (ConstraintSolver / CORE_MORNING) remains completely unaffected and keeps Math/English in morning P1-P4', async () => {
  const classes = ALL_CLASSES.filter(c => c.id === 'JS1A');
  const mathSub = ALL_SUBJECTS.find(s => s.id === 'math_jss')!;
  const engSub = ALL_SUBJECTS.find(s => s.id === 'eng_jss')!;
  const subs = [mathSub, engSub];
  const teachers: Teacher[] = [
    {
      id: 't_math_only',
      name: 'Math Teacher',
      username: 'tmath',
      recoveryCode: 'M1',
      subjectsTaught: [mathSub.id],
      assignedClasses: ['JS1A'],
      availability: {},
      isCompleted: true,
    },
    {
      id: 't_eng_only',
      name: 'English Teacher',
      username: 'teng',
      recoveryCode: 'E1',
      subjectsTaught: [engSub.id],
      assignedClasses: ['JS1A'],
      availability: {},
      isCompleted: true,
    },
  ];

  const solver = new ConstraintSolver(
    teachers,
    classes,
    subs,
    { goal: 'BALANCED', forceSinglePeriods: true, distributionMode: 'CORE_MORNING' }
  );
  const res = await solver.solve();
  assert.equal(res.success, true);

  for (let d = 0; d < 5; d++) {
    for (let p = 4; p < 8; p++) {
      const cell = res.grid.JS1A?.[d]?.[p];
      if (cell && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') {
        assert.fail(`Expected Brain 1 to keep ${cell.subjectId} out of afternoon P${p + 1}`);
      }
    }
  }

  // Meanwhile EvenRandomSolver (Brain 2) places lessons evenly across afternoon as well
  const randomSolver = new EvenRandomSolver(
    teachers,
    classes,
    subs,
    { goal: 'BALANCED', forceSinglePeriods: true, distributionMode: 'EVEN_RANDOM' }
  );
  const randomRes = await randomSolver.solve();
  assert.equal(randomRes.success, true);
  let afternoonCount = 0;
  for (let d = 0; d < 5; d++) {
    for (let p = 4; p < 8; p++) {
      const cell = randomRes.grid.JS1A?.[d]?.[p];
      if (cell && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') afternoonCount++;
    }
  }
  assert.ok(afternoonCount > 0, 'Expected EvenRandomSolver to distribute subjects into afternoon periods');
});
