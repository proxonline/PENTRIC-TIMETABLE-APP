import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyManualSlotPlacement,
  buildEmptyBlankTimetable,
  evaluateManualPlacement,
  getClassManualProgress,
  scanManualGridSummary
} from './manualPlacement';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { Availability, Room, Teacher } from '../types';

function makeAvail(defaultVal: Availability = Availability.AVAILABLE): Record<number, Record<number, Availability>> {
  const out: Record<number, Record<number, Availability>> = {};
  for (let d = 0; d < 5; d++) {
    out[d] = {};
    for (let p = 0; p < 8; p++) {
      out[d][p] = defaultVal;
    }
  }
  return out;
}

const sampleTeachers: Teacher[] = [
  {
    id: 't_math_1',
    username: 'ade',
    name: 'Mr. Ade',
    recoveryCode: '111111',
    subjectsTaught: ['math_jss', 'math_sci'],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: (() => {
      const av = makeAvail();
      av[0][1] = Availability.UNAVAILABLE;
      av[1][2] = Availability.AVOID;
      av[2][0] = Availability.PREFER;
      return av;
    })(),
    isCompleted: true
  },
  {
    id: 't_math_2',
    username: 'bola',
    name: 'Mrs. Bola',
    recoveryCode: '222222',
    subjectsTaught: ['math_jss'],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: makeAvail(),
    isCompleted: true
  },
  {
    id: 't_eng_1',
    username: 'chidi',
    name: 'Mr. Chidi',
    recoveryCode: '333333',
    subjectsTaught: ['eng_jss'],
    assignedClasses: ['JS1A', 'JS1B'],
    availability: makeAvail(),
    isCompleted: true
  }
];

const sampleRooms: Room[] = [
  { id: 'rm1', name: 'Science Lab 1', capacity: 35, type: 'LAB' },
  { id: 'rm2', name: 'Room 102', capacity: 40, type: 'CLASSROOM' }
];

test('buildEmptyBlankTimetable creates clean 5x8 slots with Friday P7-P8 reserved for Worship', () => {
  const grid = buildEmptyBlankTimetable(ALL_CLASSES);
  assert.ok(grid['JS1A']);
  assert.equal(grid['JS1A'][0][0], null);
  assert.equal(grid['JS1A'][4][5], null);
  assert.equal(grid['JS1A'][4][6]?.subjectId, 'WORSHIP');
  assert.equal(grid['JS1A'][4][7]?.subjectId, 'WORSHIP');
});

test('evaluateManualPlacement detects Teacher Interclash and recommends free qualified teacher', () => {
  let grid = buildEmptyBlankTimetable(ALL_CLASSES);
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1A',
    day: 0,
    period: 0,
    subjectId: 'math_jss',
    teacherId: 't_math_1',
    classes: ALL_CLASSES
  });

  const evalResult = evaluateManualPlacement({
    grid,
    classId: 'JS1B',
    day: 0,
    period: 0,
    subjectId: 'math_jss',
    teacherId: 't_math_1',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS,
    rooms: sampleRooms
  });

  assert.equal(evalResult.hasCritical, true);
  assert.ok(evalResult.criticalIssues.some(i => i.code === 'TEACHER_INTERCLASH'));
  assert.ok(evalResult.criticalIssues[0].message.includes('JS1A'));

  const freeAlternative = evalResult.teacherOptions.find(o => o.teacher.id === 't_math_2');
  assert.ok(freeAlternative);
  assert.equal(freeAlternative.status, 'FREE');
});

test('evaluateManualPlacement detects Room Clash, Teacher Unavailability, and Reserved Worship', () => {
  let grid = buildEmptyBlankTimetable(ALL_CLASSES);
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1A',
    day: 0,
    period: 2,
    subjectId: 'eng_jss',
    teacherId: 't_eng_1',
    roomId: 'rm1',
    classes: ALL_CLASSES
  });

  // Room clash on Mon P3
  const roomClashEval = evaluateManualPlacement({
    grid,
    classId: 'JS1B',
    day: 0,
    period: 2,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    roomId: 'rm1',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS,
    rooms: sampleRooms
  });
  assert.ok(roomClashEval.criticalIssues.some(i => i.code === 'ROOM_CLASH'));

  // Teacher unavailable on Mon P2 (index 1)
  const unavailEval = evaluateManualPlacement({
    grid,
    classId: 'JS1A',
    day: 0,
    period: 1,
    subjectId: 'math_jss',
    teacherId: 't_math_1',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS,
    rooms: sampleRooms
  });
  assert.ok(unavailEval.criticalIssues.some(i => i.code === 'TEACHER_UNAVAILABLE'));

  // Reserved Friday P7 Worship
  const worshipEval = evaluateManualPlacement({
    grid,
    classId: 'JS1A',
    day: 4,
    period: 6,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS
  });
  assert.ok(worshipEval.criticalIssues.some(i => i.code === 'RESERVED_WORSHIP'));
});

test('evaluateManualPlacement flags curriculum stream mismatch and daily/weekly quota limits', () => {
  let grid = buildEmptyBlankTimetable(ALL_CLASSES);

  // Physics (Science) in SS1BC (Business/Commercial)
  const mismatch = evaluateManualPlacement({
    grid,
    classId: 'SS1BC',
    day: 0,
    period: 0,
    subjectId: 'phy_sci',
    teacherId: 't_math_2',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS
  });
  assert.ok(mismatch.criticalIssues.some(i => i.code === 'INELIGIBLE_SUBJECT'));

  // Daily cap exceeded: his_jss (max 1/day, 1/week) placed twice on Monday
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1A',
    day: 0,
    period: 0,
    subjectId: 'his_jss',
    teacherId: 't_eng_1',
    classes: ALL_CLASSES
  });

  const dailyOver = evaluateManualPlacement({
    grid,
    classId: 'JS1A',
    day: 0,
    period: 3,
    subjectId: 'his_jss',
    teacherId: 't_eng_1',
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS
  });
  assert.ok(dailyOver.warningIssues.some(i => i.code === 'DAILY_LIMIT_EXCEEDED'));
  assert.ok(dailyOver.warningIssues.some(i => i.code === 'WEEKLY_QUOTA_EXCEEDED'));
});

test('evaluateManualPlacement validates 2X Double Period bounds, break crossings, and double-slot placement', () => {
  let grid = buildEmptyBlankTimetable(ALL_CLASSES);

  // Double period on P8 (index 7) is out of bounds
  const outOfBounds = evaluateManualPlacement({
    grid,
    classId: 'JS1A',
    day: 0,
    period: 7,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    isDouble: true,
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS
  });
  assert.ok(outOfBounds.criticalIssues.some(i => i.code === 'DOUBLE_PERIOD_OUT_OF_BOUNDS'));

  // Double period on P4 (index 3) crosses Short Break
  const spansBreak = evaluateManualPlacement({
    grid,
    classId: 'JS1A',
    day: 0,
    period: 3,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    isDouble: true,
    classes: ALL_CLASSES,
    teachers: sampleTeachers,
    subjects: ALL_SUBJECTS
  });
  assert.ok(spansBreak.warningIssues.some(i => i.code === 'DOUBLE_PERIOD_BREAK_SPAN'));

  // Valid double period on Tue P1-P2
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1A',
    day: 1,
    period: 0,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    isDouble: true,
    classes: ALL_CLASSES
  });
  assert.equal(grid['JS1A'][1][0]?.subjectId, 'math_jss');
  assert.equal(grid['JS1A'][1][0]?.isDouble, true);
  assert.equal(grid['JS1A'][1][1]?.subjectId, 'math_jss');
  assert.equal(grid['JS1A'][1][1]?.isDouble, true);

  const progress = getClassManualProgress(grid, ALL_CLASSES[0], ALL_SUBJECTS);
  assert.equal(progress.placedLessons, 2);
});

test('scanManualGridSummary aggregates school-wide clashes and progress cleanly', () => {
  let grid = buildEmptyBlankTimetable(ALL_CLASSES);
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1A',
    day: 0,
    period: 0,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    roomId: 'rm2',
    classes: ALL_CLASSES
  });
  // Intentionally inject interclash + room clash in JS1B
  grid = applyManualSlotPlacement(grid, {
    classId: 'JS1B',
    day: 0,
    period: 0,
    subjectId: 'math_jss',
    teacherId: 't_math_2',
    roomId: 'rm2',
    classes: ALL_CLASSES
  });

  const audit = scanManualGridSummary(grid, ALL_CLASSES, ALL_SUBJECTS, sampleTeachers, sampleRooms);
  assert.ok(audit.criticalCount >= 2);
  assert.ok(audit.items.some(i => i.category === 'INTER_CLASH'));
  assert.ok(audit.items.some(i => i.category === 'ROOM_CLASH'));
  assert.equal(audit.classProgress['JS1A'].placedLessons, 1);
  assert.equal(audit.classProgress['JS1B'].placedLessons, 1);
});
