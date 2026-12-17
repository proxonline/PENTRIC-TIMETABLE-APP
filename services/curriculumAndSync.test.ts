import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_CLASSES,
  ALL_SUBJECTS,
  JSS_SUBJECTS,
  SSS_SCIENCE_SUBJECTS,
  SSS_BC_SUBJECTS,
  TIMETABLE_CONFIG
} from '../constants';
import {
  computeClassesWeeklyLoadSummary,
  formatSubjectScopeLabel,
  getEligibleSubjectsForClass,
  getSubjectStream,
  getSubjectTargetClasses,
  isSubjectEligibleForClass
} from './curriculum_eligibility';
import { generateTimetable } from './generator';
import { Subject, Teacher } from '../types';

test('BST (Basic Science and Technology) targeted to JSS 2 & JSS 3 applies strictly to JS2* and JS3*, never JS1* or SS*', () => {
  const bstSubject: Subject = {
    id: 'bst_jss23',
    name: 'BST (Basic Science and Technology)',
    code: 'BST',
    category: 'JSS',
    level: 'JUNIOR',
    stream: 'ALL',
    eligibleClassIds: ['JS2A', 'JS2B', 'JS2C', 'JS2D', 'JS3A', 'JS3B', 'JS3C'],
    isCore: true,
    defaultPeriodCount: 3,
    periodsPerWeek: 3,
    maxPerDay: 1
  };

  const targetClasses = getSubjectTargetClasses(bstSubject, ALL_CLASSES);
  const targetIds = targetClasses.map(c => c.id);

  assert.deepEqual(targetIds, ['JS2A', 'JS2B', 'JS2C', 'JS2D', 'JS3A', 'JS3B', 'JS3C']);
  assert.equal(isSubjectEligibleForClass(bstSubject, ALL_CLASSES.find(c => c.id === 'JS1A')!), false);
  assert.equal(isSubjectEligibleForClass(bstSubject, ALL_CLASSES.find(c => c.id === 'JS1D')!), false);
  assert.equal(isSubjectEligibleForClass(bstSubject, ALL_CLASSES.find(c => c.id === 'JS2A')!), true);
  assert.equal(isSubjectEligibleForClass(bstSubject, ALL_CLASSES.find(c => c.id === 'JS3C')!), true);
  assert.equal(isSubjectEligibleForClass(bstSubject, ALL_CLASSES.find(c => c.id === 'SS3A1')!), false);

  assert.equal(formatSubjectScopeLabel(bstSubject, ALL_CLASSES), 'JSS 2 & JSS 3 (7 classes)');
});

test('JAMB Maths & JAMB English classify as ALL stream and target only SS3 classes', () => {
  const jambMaths: Subject = {
    id: 'jamb_math_ss3',
    name: 'JAMB Maths',
    code: 'JMTH',
    category: 'SSS_SCIENCE', // Even if created from Science tab originally
    level: 'SENIOR',
    eligibleClassIds: ['SS3A1', 'SS3A2', 'SS3BC'],
    isCore: true,
    defaultPeriodCount: 2,
    periodsPerWeek: 2,
    maxPerDay: 1
  };

  const jambEnglish: Subject = {
    id: 'jamb_eng_ss3',
    name: 'JAMB English',
    code: 'JENG',
    category: 'SENIOR',
    level: 'SENIOR',
    stream: 'ALL',
    eligibleClassIds: ['SS3A1', 'SS3A2', 'SS3BC'],
    isCore: true,
    defaultPeriodCount: 2,
    periodsPerWeek: 2,
    maxPerDay: 1
  };

  assert.equal(getSubjectStream(jambMaths), 'ALL');
  assert.equal(getSubjectStream(jambEnglish), 'ALL');

  const mathTargets = getSubjectTargetClasses(jambMaths, ALL_CLASSES).map(c => c.id);
  const engTargets = getSubjectTargetClasses(jambEnglish, ALL_CLASSES).map(c => c.id);

  assert.deepEqual(mathTargets, ['SS3A1', 'SS3A2', 'SS3BC']);
  assert.deepEqual(engTargets, ['SS3A1', 'SS3A2', 'SS3BC']);
  assert.equal(isSubjectEligibleForClass(jambMaths, ALL_CLASSES.find(c => c.id === 'SS2A1')!), false);
  assert.equal(isSubjectEligibleForClass(jambEnglish, ALL_CLASSES.find(c => c.id === 'SS1BC')!), false);
  assert.equal(formatSubjectScopeLabel(jambMaths, ALL_CLASSES), 'All SS3 (SS3A1, SS3A2, SS3BC)');
});

test('JAMB Chemistry, JAMB Physics, JAMB Biology classify strictly as SCIENCE and target SS3 Science only', () => {
  const jambSubjects: Subject[] = [
    {
      id: 'jamb_chem_ss3',
      name: 'JAMB Chemistry',
      code: 'JCHM',
      category: 'SENIOR',
      level: 'SENIOR',
      stream: 'SCIENCE',
      eligibleClassIds: ['SS3A1', 'SS3A2'],
      isCore: true,
      defaultPeriodCount: 2,
      periodsPerWeek: 2,
      maxPerDay: 1
    },
    {
      id: 'jamb_phy_ss3',
      name: 'JAMB Physics',
      code: 'JPHY',
      category: 'SENIOR',
      level: 'SENIOR',
      stream: 'SCIENCE',
      eligibleClassIds: ['SS3A1', 'SS3A2'],
      isCore: true,
      defaultPeriodCount: 2,
      periodsPerWeek: 2,
      maxPerDay: 1
    },
    {
      id: 'jamb_bio_ss3',
      name: 'JAMB Biology',
      code: 'JBIO',
      category: 'SENIOR',
      level: 'SENIOR',
      stream: 'SCIENCE',
      eligibleClassIds: ['SS3A1', 'SS3A2'],
      isCore: true,
      defaultPeriodCount: 2,
      periodsPerWeek: 2,
      maxPerDay: 1
    }
  ];

  for (const sub of jambSubjects) {
    assert.equal(getSubjectStream(sub), 'SCIENCE');
    const targets = getSubjectTargetClasses(sub, ALL_CLASSES).map(c => c.id);
    assert.deepEqual(targets, ['SS3A1', 'SS3A2']);
    assert.equal(isSubjectEligibleForClass(sub, ALL_CLASSES.find(c => c.id === 'SS3BC')!), false);
    assert.equal(isSubjectEligibleForClass(sub, ALL_CLASSES.find(c => c.id === 'SS2A1')!), false);
    assert.equal(formatSubjectScopeLabel(sub, ALL_CLASSES), 'SS3 Science (SS3A1, SS3A2)');
  }
});

test('computeClassesWeeklyLoadSummary distinguishes class cohorts when class-targeted subjects are added', () => {
  const bstSubject: Subject = {
    id: 'bst_jss23',
    name: 'BST (Basic Science and Technology)',
    code: 'BST',
    category: 'JSS',
    level: 'JUNIOR',
    stream: 'ALL',
    eligibleClassIds: ['JS2A', 'JS2B', 'JS2C', 'JS2D', 'JS3A', 'JS3B', 'JS3C'],
    isCore: true,
    defaultPeriodCount: 3,
    periodsPerWeek: 3,
    maxPerDay: 1
  };

  // Simulate reducing an elective or leaving JS2-3 with +3 for clear differentiation check
  const jssClasses = ALL_CLASSES.filter(c => c.level === 'JUNIOR');
  const summary = computeClassesWeeklyLoadSummary(
    jssClasses,
    [...JSS_SUBJECTS, bstSubject],
    TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS
  );

  assert.equal(summary.minAssigned, 38); // JS1A-D untouched at 38
  assert.equal(summary.maxAssigned, 41); // JS2/JS3 include 38 + 3 = 41
  assert.equal(summary.hasVariance, true);
  assert.equal(summary.groups.length, 2);
});

test('Rebalanced curriculum with JSS2-3 BST and SS3 JAMB subjects solves completely in generateTimetable', async () => {
  // Adjust JSS2-3 & SS3 subjects so every class fits cleanly in <= 38 weekly periods
  const customJss = JSS_SUBJECTS.map(s =>
    s.id === 'scs_jss' ? { ...s, eligibleClassIds: ['JS1A', 'JS1B', 'JS1C', 'JS1D'] } : s
  );
  const bstSubject: Subject = {
    id: 'bst_jss23',
    name: 'BST (Basic Science and Technology)',
    code: 'BST',
    category: 'JSS',
    level: 'JUNIOR',
    stream: 'ALL',
    eligibleClassIds: ['JS2A', 'JS2B', 'JS2C', 'JS2D', 'JS3A', 'JS3B', 'JS3C'],
    isCore: true,
    defaultPeriodCount: 3,
    periodsPerWeek: 3,
    maxPerDay: 1
  };

  // For SS3 Science, trade 1 period from math/eng/phy/chem/bio (5 -> 4) & td (4 -> 3) -> +6 periods for JAMB Chem/Phys/Bio/Math/Eng
  const customSci = SSS_SCIENCE_SUBJECTS.map(s => {
    if (['phy_sci', 'chem_sci', 'bio_sci', 'math_sci', 'eng_sci'].includes(s.id)) {
      return { ...s, eligibleClassIds: ['SS1A1', 'SS1A2', 'SS1A3', 'SS1A4', 'SS2A1', 'SS2A2', 'SS2A3', 'SS2A4'] };
    }
    return s;
  });

  const ss3SciRegularReplaced: Subject[] = [
    { id: 'phy_ss3', name: 'Physics', code: 'PHYS', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 4, periodsPerWeek: 4, maxPerDay: 1 },
    { id: 'chem_ss3', name: 'Chemistry', code: 'CHEM', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 4, periodsPerWeek: 4, maxPerDay: 1 },
    { id: 'bio_ss3', name: 'Biology', code: 'BIOL', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 4, periodsPerWeek: 4, maxPerDay: 1 },
    { id: 'math_ss3', name: 'Mathematics', code: 'MATH', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 4, periodsPerWeek: 4, maxPerDay: 2 },
    { id: 'eng_ss3', name: 'English', code: 'ENGL', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 4, periodsPerWeek: 4, maxPerDay: 2 },
    { id: 'jamb_chem', name: 'JAMB Chemistry', code: 'JCHM', category: 'SENIOR', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 1, periodsPerWeek: 1, maxPerDay: 1 },
    { id: 'jamb_phy', name: 'JAMB Physics', code: 'JPHY', category: 'SENIOR', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 1, periodsPerWeek: 1, maxPerDay: 1 },
    { id: 'jamb_bio', name: 'JAMB Biology', code: 'JBIO', category: 'SENIOR', level: 'SENIOR', stream: 'SCIENCE', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 1, periodsPerWeek: 1, maxPerDay: 1 },
    { id: 'jamb_math', name: 'JAMB Maths', code: 'JMTH', category: 'SENIOR', level: 'SENIOR', stream: 'ALL', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 1, periodsPerWeek: 1, maxPerDay: 1 },
    { id: 'jamb_eng', name: 'JAMB English', code: 'JENG', category: 'SENIOR', level: 'SENIOR', stream: 'ALL', eligibleClassIds: ['SS3A1', 'SS3A2'], isCore: true, defaultPeriodCount: 1, periodsPerWeek: 1, maxPerDay: 1 }
  ];

  const allTestSubjects = [...customJss, bstSubject, ...customSci, ...ss3SciRegularReplaced, ...SSS_BC_SUBJECTS];
  const teachers: Teacher[] = allTestSubjects.map((sub, idx) => ({
    id: `t_curr_${idx}`,
    name: `Teacher ${sub.name}`,
    username: `tcurr${idx}`,
    recoveryCode: '000000',
    subjectsTaught: [sub.id],
    assignedClasses: ALL_CLASSES.filter(c => isSubjectEligibleForClass(sub, c)).map(c => c.id),
    availability: {},
    isCompleted: true
  }));

  const targetClasses = [
    ALL_CLASSES.find(c => c.id === 'JS1A')!,
    ALL_CLASSES.find(c => c.id === 'JS2A')!,
    ALL_CLASSES.find(c => c.id === 'SS2A1')!,
    ALL_CLASSES.find(c => c.id === 'SS3A1')!
  ];

  for (const cls of targetClasses) {
    const elig = getEligibleSubjectsForClass(cls, allTestSubjects);
    const total = elig.reduce((acc, s) => acc + (s.defaultPeriodCount || 0), 0);
    assert.equal(total, 38, `Expected ${cls.id} to have 38 weekly periods`);
  }

  const res = await generateTimetable(
    teachers,
    targetClasses,
    allTestSubjects,
    'BALANCED',
    () => {},
    {
      goal: 'BALANCED',
      forceSinglePeriods: false,
      distributionMode: 'CORE_MORNING'
    }
  );
  assert.equal(res.success, true);
  assert.ok(res.timetable.JS1A);
  assert.ok(res.timetable.JS2A);
  assert.ok(res.timetable.SS2A1);
  assert.ok(res.timetable.SS3A1);

  const countSub = (classId: string, subjectId: string) => {
    let count = 0;
    for (let d = 0; d < 5; d++) {
      for (let p = 0; p < 8; p++) {
        if (res.timetable[classId]?.[d]?.[p]?.subjectId === subjectId) count++;
      }
    }
    return count;
  };

  assert.equal(countSub('JS1A', 'bst_jss23'), 0);
  assert.equal(countSub('JS2A', 'bst_jss23'), 3);
  assert.equal(countSub('SS2A1', 'jamb_chem'), 0);
  assert.equal(countSub('SS3A1', 'jamb_chem'), 1);
  assert.equal(countSub('SS3A1', 'jamb_math'), 1);
  assert.equal(countSub('SS3A1', 'jamb_eng'), 1);
});
