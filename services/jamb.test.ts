import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_JAMB_CONFIG,
  checkJambSubjectDeletion,
  filterJambAssignmentsForTeacher,
  formatJambPeriodTimeLabel,
  getJambVisibilityForTeacher,
  getOrphanedJambTeacherIds,
  getTeacherSelectedJambSubjectIds,
  normalizeJambAssignment,
  normalizeJambConfig,
  normalizeJambSubject,
  projectJambOntoClassGrid,
  syncJambSubjectTeacherDeltaToAssignments,
  syncTeacherAssignmentsForSelection,
  syncTeacherJambSubjectMembership,
  validateJambAssignment,
} from './jamb';
import { findTimetableClashes, checkTeacherBusyAtSlot } from './clashDetection';
import { buildPersonalTeacherTimetable, buildTeacherScheduleSummary } from './teacherDashboardUtils';
import { Class, JambAssignment, JambConfig, JambSubject, Teacher, TimetableGrid } from '../types';

const CLASSES: Class[] = [
  { id: 'SS3A1', name: 'SS3 Science', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE' },
  { id: 'SS3A2', name: 'SS3 Science B', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE' },
  { id: 'SS3BC', name: 'SS3 BC', category: 'SSS_BC', level: 'SENIOR', stream: 'BC' },
  { id: 'JS1A', name: 'JS1 A', category: 'JSS', level: 'JUNIOR', stream: 'GENERAL' },
];

const TEACHERS: Teacher[] = [
  {
    id: 't_eng',
    name: 'Mrs. Ada English',
    username: 'ada',
    assignedClasses: ['SS3A1', 'SS3BC'],
    subjectsTaught: ['eng_sci'],
    availability: [],
    recoveryCode: 'REC1',
    isCompleted: true,
  },
  {
    id: 't_phy',
    name: 'Mr. Bala Physics',
    username: 'bala',
    assignedClasses: ['SS3A1'],
    subjectsTaught: ['phy_sci'],
    availability: [],
    recoveryCode: 'REC2',
    isCompleted: true,
  },
  {
    id: 't_eco',
    name: 'Mrs. Chidi Economics',
    username: 'chidi',
    assignedClasses: ['SS3BC'],
    subjectsTaught: ['eco_bc'],
    availability: [],
    recoveryCode: 'REC3',
    isCompleted: true,
  },
  {
    id: 't_chem',
    name: 'Dr. Dami Chemistry',
    username: 'dami',
    assignedClasses: ['SS3A2'],
    subjectsTaught: ['chem_sci'],
    availability: [],
    recoveryCode: 'REC4',
    isCompleted: true,
  },
  {
    id: 't_ss3_observer',
    name: 'Mr. Femi SS3 Biology',
    username: 'femi',
    assignedClasses: ['SS3A1'],
    subjectsTaught: ['bio_sci'],
    availability: [],
    recoveryCode: 'REC5',
    isCompleted: true,
  },
  {
    id: 't_jss_only',
    name: 'Ms. Grace JSS',
    username: 'grace',
    assignedClasses: ['JS1A'],
    subjectsTaught: ['math_jss'],
    availability: [],
    recoveryCode: 'REC6',
    isCompleted: true,
  },
];

const ACTIVE_CONFIG: JambConfig = {
  enabled: true,
  days: [0, 2, 4], // Mon, Wed, Fri (flexible admin config, NOT fixed)
  periods: [0, 1, 5], // P1, P2, P6
  startTime: '08:00',
  periodDuration: 50,
  allowNonAssociatedTeacherView: false,
};

const JAMB_SUBJECTS: JambSubject[] = [
  {
    id: 'j_eng',
    name: 'JAMB English',
    code: 'JENG',
    isShared: true,
    participatingClassIds: ['SS3A1', 'SS3BC'],
    assignedTeacherIds: ['t_eng'],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'j_phy',
    name: 'JAMB Physics',
    code: 'JPHY',
    isShared: false,
    participatingClassIds: ['SS3A1'],
    assignedTeacherIds: ['t_phy'],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'j_eco',
    name: 'JAMB Economics',
    code: 'JECO',
    isShared: false,
    participatingClassIds: ['SS3BC'],
    assignedTeacherIds: ['t_eco'],
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: 'j_chem',
    name: 'JAMB Chemistry',
    code: 'JCHM',
    isShared: false,
    participatingClassIds: ['SS3A2'],
    assignedTeacherIds: ['t_chem'],
    createdAt: 1,
    updatedAt: 1,
  },
];

test('JAMB defaults to editable Mon–Fri and Period 1 & 2 with zero hard-coded subjects or classes', () => {
  assert.equal(DEFAULT_JAMB_CONFIG.enabled, false);
  assert.deepEqual(DEFAULT_JAMB_CONFIG.days, [0, 1, 2, 3, 4]);
  assert.deepEqual(DEFAULT_JAMB_CONFIG.periods, [0, 1]);
  assert.equal(DEFAULT_JAMB_CONFIG.allowNonAssociatedTeacherView, false);

  // Admins can override to any custom days/periods or leave empty
  const normalized = normalizeJambConfig({ enabled: true, days: [4, 2, 2, 99], periods: [5, 0, 5] });
  assert.deepEqual(normalized.days, [2, 4]);
  assert.deepEqual(normalized.periods, [0, 5]);

  const cleared = normalizeJambConfig({ enabled: true, days: [], periods: [] });
  assert.deepEqual(cleared.days, []);
  assert.deepEqual(cleared.periods, []);
});

test('Shared JAMB lesson stays a single underlying assignment across multiple classes with zero false clash and counts once in workload', () => {
  const sharedEng: JambAssignment = {
    id: 'asg_shared_eng',
    jambSubjectId: 'j_eng',
    isShared: true,
    classIds: ['SS3A1', 'SS3BC'],
    teacherIds: ['t_eng'],
    day: 0,
    period: 0,
    createdAt: 1,
    updatedAt: 1,
  };

  // Valid to schedule
  const validation = validateJambAssignment({
    candidate: sharedEng,
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(validation.valid, true);

  // Project onto an empty base grid (original untouched)
  const baseGrid: TimetableGrid = {};
  const projected = projectJambOntoClassGrid({
    baseGrid,
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    assignments: [sharedEng],
    classes: CLASSES,
  });
  assert.deepEqual(baseGrid, {}); // never mutates underlying grid

  // Appears on BOTH SS3 Science and SS3 BC with the exact same jambAssignmentId
  assert.equal(projected.SS3A1[0][0].jambAssignmentId, 'asg_shared_eng');
  assert.equal(projected.SS3BC[0][0].jambAssignmentId, 'asg_shared_eng');
  assert.equal(projected.SS3A1[0][0].isJambShared, true);
  assert.equal(projected.SS3BC[0][0].isJambShared, true);
  // Does NOT auto-appear on SS3A2 or JS1A
  assert.equal(projected.SS3A2, undefined);
  assert.equal(projected.JS1A, undefined);

  // Zero false INTER_CLASH across both participating classes
  const clashReport = findTimetableClashes(projected, CLASSES, TEACHERS);
  assert.equal(clashReport.hasClashes, false);
  assert.equal(clashReport.interclashes.length, 0);

  // checkTeacherBusyAtSlot ignores the same shared assignment when editing
  const selfCheck = checkTeacherBusyAtSlot(projected, 't_eng', 0, 0, 'SS3A1', CLASSES, 'asg_shared_eng');
  assert.equal(selfCheck.busy, false);

  // Teacher personal timetable displays combined classes and counts workload as 1 period, NOT 2
  const personal = buildPersonalTeacherTimetable({
    teacherId: 't_eng',
    grid: projected,
    configuredClasses: CLASSES,
    allTeachers: TEACHERS,
  });
  assert.equal(personal.totalPeriods, 1);
  assert.equal(personal.clashes.length, 0);
  assert.equal(personal.personalDayGrid[0][0]?._displayClass, 'SS3 Science + SS3 BC');
});

test('Simultaneous multi-teacher JAMB lessons in different classes are valid with no arbitrary teacher limit', () => {
  const phy: JambAssignment = {
    id: 'asg_phy',
    jambSubjectId: 'j_phy',
    isShared: false,
    classIds: ['SS3A1'],
    teacherIds: ['t_phy'],
    day: 2,
    period: 5,
    createdAt: 1,
    updatedAt: 1,
  };
  const eco: JambAssignment = {
    id: 'asg_eco',
    jambSubjectId: 'j_eco',
    isShared: false,
    classIds: ['SS3BC'],
    teacherIds: ['t_eco'],
    day: 2,
    period: 5,
    createdAt: 1,
    updatedAt: 1,
  };
  const chem: JambAssignment = {
    id: 'asg_chem',
    jambSubjectId: 'j_chem',
    isShared: false,
    classIds: ['SS3A2'],
    teacherIds: ['t_chem'],
    day: 2,
    period: 5,
    createdAt: 1,
    updatedAt: 1,
  };

  const vEco = validateJambAssignment({
    candidate: eco,
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [phy],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(vEco.valid, true);

  const vChem = validateJambAssignment({
    candidate: chem,
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [phy, eco],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(vChem.valid, true);

  // Even 4 co-teachers assigned to a single JAMB session produces zero Extraclash cap errors
  const teamJamb: JambAssignment = {
    id: 'asg_team',
    jambSubjectId: 'j_eng',
    isShared: true,
    classIds: ['SS3A1', 'SS3BC'],
    teacherIds: ['t_eng', 't_phy', 't_eco', 't_chem'],
    day: 4,
    period: 1,
    createdAt: 1,
    updatedAt: 1,
  };
  const teamGrid = projectJambOntoClassGrid({
    baseGrid: {},
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    assignments: [teamJamb],
    classes: CLASSES,
  });
  const teamClashes = findTimetableClashes(teamGrid, CLASSES, TEACHERS);
  assert.equal(teamClashes.hasClashes, false);
  assert.equal(teamClashes.extraclashMultiTeacher.length, 0);
});

test('Genuine teacher and class conflicts are blocked against both JAMB and regular timetable slots', () => {
  const existingJamb: JambAssignment = {
    id: 'asg_1',
    jambSubjectId: 'j_phy',
    isShared: false,
    classIds: ['SS3A1'],
    teacherIds: ['t_phy'],
    day: 0,
    period: 1,
    createdAt: 1,
    updatedAt: 1,
  };

  // Same teacher teaching an unrelated JAMB lesson at same time -> BLOCK
  const teacherConflict = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_eco',
      isShared: false,
      classIds: ['SS3BC'],
      teacherIds: ['t_phy'],
      day: 0,
      period: 1,
    },
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [existingJamb],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(teacherConflict.valid, false);
  assert.ok(teacherConflict.errors.some((e) => e.kind === 'TEACHER_JAMB_CLASH'));

  // Same class booked in two unrelated JAMB lessons at same time -> BLOCK
  const classConflict = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_eco',
      isShared: false,
      classIds: ['SS3A1'],
      teacherIds: ['t_eco'],
      day: 0,
      period: 1,
    },
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [existingJamb],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(classConflict.valid, false);
  assert.ok(classConflict.errors.some((e) => e.kind === 'CLASS_JAMB_CLASH'));

  // Regular timetable conflict: teacher or class busy in regular grid -> BLOCK
  const regularGrid: TimetableGrid = {
    SS3A2: {
      0: {
        5: { subjectId: 'chem_sci', teacherId: 't_chem' },
      },
    },
  };
  const regularConflict = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_eng',
      isShared: false,
      classIds: ['SS3A2'],
      teacherIds: ['t_chem'],
      day: 0,
      period: 5,
    },
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [],
    regularGrid,
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(regularConflict.valid, false);
  assert.ok(regularConflict.errors.some((e) => e.kind === 'CLASS_REGULAR_CLASH'));
  assert.ok(regularConflict.errors.some((e) => e.kind === 'TEACHER_REGULAR_CLASH'));

  // Disabled JAMB config blocks scheduling
  const disabledCheck = validateJambAssignment({
    candidate: existingJamb,
    config: { ...ACTIVE_CONFIG, enabled: false },
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [],
    classes: CLASSES,
    teachers: TEACHERS,
  });
  assert.equal(disabledCheck.valid, false);
  assert.ok(disabledCheck.errors.some((e) => e.kind === 'DISABLED'));
});

test('SS3 teacher visibility distinguishes Viewing Only vs Teaching and excludes non-associated teachers unless permitted', () => {
  const jambLessons: JambAssignment[] = [
    {
      id: 'asg_phy_only',
      jambSubjectId: 'j_phy',
      isShared: false,
      classIds: ['SS3A1'],
      teacherIds: ['t_phy'],
      day: 0,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'asg_eco_only',
      jambSubjectId: 'j_eco',
      isShared: false,
      classIds: ['SS3BC'],
      teacherIds: ['t_eco'],
      day: 0,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // Assigned Physics teacher: teaches Physics (NOT Economics)
  const phyVis = getJambVisibilityForTeacher({
    teacher: TEACHERS.find((t) => t.id === 't_phy'),
    config: ACTIVE_CONFIG,
    assignments: jambLessons,
  });
  assert.deepEqual(phyVis.teachingAssignments.map((a) => a.id), ['asg_phy_only']);
  assert.deepEqual(phyVis.viewingAssignments, []);

  // SS3 Biology observer (teaches SS3A1, not assigned to JAMB Physics): sees Physics as VIEWING ONLY, zero teaching assignments
  const observerVis = getJambVisibilityForTeacher({
    teacher: TEACHERS.find((t) => t.id === 't_ss3_observer'),
    config: ACTIVE_CONFIG,
    assignments: jambLessons,
  });
  assert.equal(observerVis.teachingAssignments.length, 0);
  assert.deepEqual(observerVis.viewingAssignments.map((a) => a.id), ['asg_phy_only']);

  // View-only cell projected into class view does NOT add to observer's personal workload
  const observerGrid = projectJambOntoClassGrid({
    baseGrid: {},
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    assignments: observerVis.viewingAssignments,
    classes: CLASSES,
    markViewOnlyForTeacherId: 't_ss3_observer',
  });
  assert.equal(observerGrid.SS3A1[0][0].isViewOnly, true);
  const observerPersonal = buildPersonalTeacherTimetable({
    teacherId: 't_ss3_observer',
    grid: observerGrid,
    configuredClasses: CLASSES,
    allTeachers: TEACHERS,
  });
  assert.equal(observerPersonal.totalPeriods, 0);

  // Non-associated JSS-only teacher sees NOTHING when allowNonAssociatedTeacherView is false
  const jssVisRestricted = filterJambAssignmentsForTeacher({
    teacher: TEACHERS.find((t) => t.id === 't_jss_only'),
    config: ACTIVE_CONFIG,
    assignments: jambLessons,
  });
  assert.equal(jssVisRestricted.length, 0);

  // When admin explicitly enables allowNonAssociatedTeacherView, JSS teacher gets read-only visibility
  const jssVisAllowed = getJambVisibilityForTeacher({
    teacher: TEACHERS.find((t) => t.id === 't_jss_only'),
    config: { ...ACTIVE_CONFIG, allowNonAssociatedTeacherView: true },
    assignments: jambLessons,
  });
  assert.equal(jssVisAllowed.teachingAssignments.length, 0);
  assert.equal(jssVisAllowed.viewingAssignments.length, 2);
});

test('Flexible timing override and subject deletion safeguards work cleanly', () => {
  // Custom startTime + duration respected dynamically
  assert.equal(formatJambPeriodTimeLabel(0, ACTIVE_CONFIG), '08:00 – 08:50');
  assert.equal(formatJambPeriodTimeLabel(1, ACTIVE_CONFIG), '08:50 – 09:40');
  assert.equal(
    formatJambPeriodTimeLabel(0, ACTIVE_CONFIG, undefined, { startTimeLabel: '07:30', durationMinutes: 60 }),
    '07:30 – 08:30'
  );

  // Deletion safeguard flags linked assignments
  const assignments: JambAssignment[] = [
    {
      id: 'asg_ref_1',
      jambSubjectId: 'j_phy',
      isShared: false,
      classIds: ['SS3A1'],
      teacherIds: ['t_phy'],
      day: 0,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  const blockedDelete = checkJambSubjectDeletion('j_phy', assignments);
  assert.equal(blockedDelete.canDelete, false);
  assert.equal(blockedDelete.linkedAssignmentsCount, 1);

  const safeDelete = checkJambSubjectDeletion('j_chem', assignments);
  assert.equal(safeDelete.canDelete, true);
  assert.equal(safeDelete.linkedAssignmentsCount, 0);

  // Normalizers handle valid & malformed entries safely
  assert.equal(normalizeJambSubject({ id: 'x', name: '  ' }), null);
  assert.equal(normalizeJambAssignment({ id: 'a', jambSubjectId: 'j_phy', day: 9, period: 0 }), null);
});

test('Teacher JAMB subject selection updates membership cleanly with no teacher cap and catches invalid IDs', () => {
  const subjects: JambSubject[] = [
    {
      id: 'j_eng',
      name: 'JAMB English',
      isShared: true,
      participatingClassIds: ['SS3A1', 'SS3BC'],
      assignedTeacherIds: ['t_1', 't_2'],
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'j_phy',
      name: 'JAMB Physics',
      isShared: false,
      participatingClassIds: ['SS3A1'],
      assignedTeacherIds: ['t_3'],
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // Teacher t_3 selects both j_eng (already has 2 teachers!) and keeps j_phy
  const addRes = syncTeacherJambSubjectMembership({
    teacherId: 't_3',
    selectedSubjectIds: ['j_eng', 'j_phy'],
    jambSubjects: subjects,
    now: 100,
  });
  assert.deepEqual(addRes.invalidIds, []);
  assert.equal(addRes.changedCount, 1);
  assert.deepEqual(addRes.updatedSubjects[0].assignedTeacherIds, ['t_1', 't_2', 't_3']);
  assert.deepEqual(addRes.updatedSubjects[1].assignedTeacherIds, ['t_3']);
  assert.deepEqual(
    getTeacherSelectedJambSubjectIds({ id: 't_3' }, addRes.updatedSubjects).sort(),
    ['j_eng', 'j_phy']
  );

  // Teacher t_3 deselects j_eng -> t_1 & t_2 remain untouched
  const removeRes = syncTeacherJambSubjectMembership({
    teacherId: 't_3',
    selectedSubjectIds: ['j_phy'],
    jambSubjects: addRes.updatedSubjects,
    now: 200,
  });
  assert.equal(removeRes.changedCount, 1);
  assert.deepEqual(removeRes.updatedSubjects[0].assignedTeacherIds, ['t_1', 't_2']);
  assert.deepEqual(removeRes.updatedSubjects[1].assignedTeacherIds, ['t_3']);

  // Unknown subject IDs are flagged safely
  const invalidRes = syncTeacherJambSubjectMembership({
    teacherId: 't_3',
    selectedSubjectIds: ['j_phy', 'j_nonexistent'],
    jambSubjects: removeRes.updatedSubjects,
    now: 300,
  });
  assert.deepEqual(invalidRes.invalidIds, ['j_nonexistent']);
});

test('Teacher JAMB selection and admin subject edits sync into existing lessons with genuine clash protection', () => {
  const existingLessons: JambAssignment[] = [
    {
      id: 'asg_eng_mon_p1',
      jambSubjectId: 'j_eng',
      isShared: true,
      classIds: ['SS3A1', 'SS3BC'],
      teacherIds: [], // scheduled BEFORE teacher picked JAMB English
      day: 0,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'asg_eng_wed_p1',
      jambSubjectId: 'j_eng',
      isShared: true,
      classIds: ['SS3A1', 'SS3BC'],
      teacherIds: ['t_eng', 't_phy'], // already has 2 co-teachers (no cap!)
      day: 2,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
    {
      id: 'asg_eco_mon_p1',
      jambSubjectId: 'j_eco',
      isShared: false,
      classIds: ['SS3BC'],
      teacherIds: ['t_eco'], // t_eco is already busy Mon P1
      day: 0,
      period: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];

  // Even when config.enabled is false, t_eco gets synced into non-clashing Wed P1 lesson
  // while genuine Mon P1 teacher clash is skipped with an explicit reason
  const ecoSync = syncTeacherAssignmentsForSelection({
    teacherId: 't_eco',
    addForSubjectIds: ['j_eng'],
    removeForSubjectIds: [],
    assignments: existingLessons,
    jambSubjects: JAMB_SUBJECTS,
    config: { ...ACTIVE_CONFIG, enabled: false },
    classes: CLASSES,
    teachers: TEACHERS,
    now: 500,
  });

  assert.equal(ecoSync.addedCount, 1);
  assert.equal(ecoSync.skippedConflicts.length, 1);
  assert.equal(ecoSync.skippedConflicts[0].assignmentId, 'asg_eng_mon_p1');
  assert.deepEqual(ecoSync.updatedAssignments[0].teacherIds, []);
  assert.deepEqual(ecoSync.updatedAssignments[1].teacherIds, ['t_eng', 't_phy', 't_eco']);

  // Regular timetable clash also blocks auto-adding teacher
  const regularGrid: TimetableGrid = {
    JS1A: {
      0: {
        0: { subjectId: 'math_jss', teacherId: 't_chem' },
      },
    },
  };
  const chemSync = syncTeacherAssignmentsForSelection({
    teacherId: 't_chem',
    addForSubjectIds: ['j_eng'],
    removeForSubjectIds: [],
    assignments: ecoSync.updatedAssignments,
    jambSubjects: JAMB_SUBJECTS,
    config: ACTIVE_CONFIG,
    regularGrid,
    classes: CLASSES,
    teachers: TEACHERS,
    now: 600,
  });
  assert.equal(chemSync.addedCount, 1);
  assert.equal(chemSync.skippedConflicts.length, 1);
  assert.equal(chemSync.skippedConflicts[0].assignmentId, 'asg_eng_mon_p1');
  assert.deepEqual(chemSync.updatedAssignments[1].teacherIds, ['t_eng', 't_phy', 't_eco', 't_chem']);

  // Deselecting j_eng removes only t_eco and keeps everyone else untouched
  const deselectRes = syncTeacherAssignmentsForSelection({
    teacherId: 't_eco',
    addForSubjectIds: [],
    removeForSubjectIds: ['j_eng'],
    assignments: chemSync.updatedAssignments,
    jambSubjects: JAMB_SUBJECTS,
    config: ACTIVE_CONFIG,
    classes: CLASSES,
    teachers: TEACHERS,
    now: 700,
  });
  assert.equal(deselectRes.removedCount, 1);
  assert.deepEqual(deselectRes.updatedAssignments[1].teacherIds, ['t_eng', 't_phy', 't_chem']);

  // Admin delta sync adds t_eng to unassigned Mon P1 lesson without clobbering co-teachers on Wed P1
  const adminDelta = syncJambSubjectTeacherDeltaToAssignments({
    jambSubjectId: 'j_eng',
    addedTeacherIds: ['t_eng'],
    removedTeacherIds: ['t_phy'],
    assignments: deselectRes.updatedAssignments,
    jambSubjects: JAMB_SUBJECTS,
    config: ACTIVE_CONFIG,
    classes: CLASSES,
    teachers: TEACHERS,
    now: 800,
  });
  assert.deepEqual(adminDelta.updatedAssignments[0].teacherIds, ['t_eng']);
  assert.deepEqual(adminDelta.updatedAssignments[1].teacherIds, ['t_eng', 't_chem']);
});

test('Personal timetable projects JAMB lessons cleanly onto MY_SCHEDULE even when regular timetable is null', () => {
  const teacher = TEACHERS.find((t) => t.id === 't_eng')!;
  const mondayLesson: JambAssignment = {
    id: 'asg_eng_only',
    jambSubjectId: 'j_eng',
    isShared: true,
    classIds: ['SS3A1', 'SS3BC'],
    teacherIds: ['t_eng'],
    day: 0, // Monday
    period: 0, // Period 1
    createdAt: 1,
    updatedAt: 1,
  };

  const visibility = getJambVisibilityForTeacher({
    teacher,
    config: ACTIVE_CONFIG,
    assignments: [mondayLesson],
    regularGrid: null,
  });
  assert.equal(visibility.teachingAssignments.length, 1);

  const projected = projectJambOntoClassGrid({
    baseGrid: null,
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    assignments: visibility.teachingAssignments,
    classes: CLASSES,
  });

  // Fixed Monday date so todayAgenda deterministically includes Monday P1
  const mondayDate = new Date(2025, 0, 6, 9, 0, 0);
  const summary = buildTeacherScheduleSummary({
    teacher,
    grid: projected,
    configuredClasses: CLASSES,
    allTeachers: TEACHERS,
    currentDate: mondayDate,
  });

  assert.ok(summary.personalGrid);
  assert.equal(summary.totalPeriods, 1);
  assert.equal(summary.personalGrid.MY_SCHEDULE[0][0]?.isJamb, true);
  assert.equal(summary.personalGrid.MY_SCHEDULE[0][0]?._displaySubject, 'JAMB English');
  assert.equal(summary.personalGrid.MY_SCHEDULE[0][0]?._displayClass, 'SS3 Science + SS3 BC');
  assert.equal(summary.todayAgenda.length, 1);
  assert.equal(summary.todayAgenda[0].subjectName, 'JAMB English');
});

test('Deleted/orphaned teacher IDs never cause ghost JAMB clashes and stale isJamb grid cells are ignored', () => {
  const ghostId = 'teacher_91281803';
  const existingWithGhost: JambAssignment = {
    id: 'asg_ghost_1',
    jambSubjectId: 'j_eng',
    isShared: true,
    classIds: ['SS3A1'],
    teacherIds: [ghostId],
    day: 0,
    period: 0,
    createdAt: 1,
    updatedAt: 1,
  };

  // Detect orphaned IDs while ignoring SYSTEM/placeholder and valid teachers
  const subjectsWithGhost: JambSubject[] = [
    { ...JAMB_SUBJECTS[0], assignedTeacherIds: [ghostId, 'SYSTEM', 't_eng'] },
  ];
  assert.deepEqual(getOrphanedJambTeacherIds(subjectsWithGhost, [existingWithGhost], TEACHERS), [ghostId]);
  assert.deepEqual(getOrphanedJambTeacherIds(subjectsWithGhost, [existingWithGhost], []), [ghostId, 't_eng']);

  // No ghost TEACHER_JAMB_CLASH or TEACHER_REGULAR_CLASH when teachers list is empty
  const gridWithGhost: TimetableGrid = {
    SS3BC: {
      0: {
        0: { subjectId: 'MTH', teacherId: ghostId, teacherIds: [ghostId] },
      },
    },
    SS3A2: {
      1: {
        0: { subjectId: 'JENG', teacherId: 'SYSTEM', isJamb: true, jambAssignmentId: 'stale_jamb_id' },
      },
    },
  };
  const vGhost = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_chem',
      isShared: false,
      classIds: ['SS3A2'],
      teacherIds: [ghostId],
      day: 0,
      period: 0,
    },
    config: ACTIVE_CONFIG,
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [existingWithGhost],
    regularGrid: gridWithGhost,
    classes: CLASSES,
    teachers: [],
  });
  assert.equal(vGhost.valid, true);
  assert.equal(vGhost.errors.some((e) => e.kind === 'TEACHER_JAMB_CLASH'), false);
  assert.equal(vGhost.errors.some((e) => e.kind === 'TEACHER_REGULAR_CLASH'), false);

  // Stale isJamb cell on Tuesday P1 must NOT block scheduling a new JAMB lesson
  const vStaleJamb = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_chem',
      isShared: false,
      classIds: ['SS3A2'],
      teacherIds: [],
      day: 1,
      period: 0,
    },
    config: { ...ACTIVE_CONFIG, days: [0, 1, 2, 3, 4] },
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [],
    regularGrid: gridWithGhost,
    classes: CLASSES,
    teachers: [],
  });
  assert.equal(vStaleJamb.valid, true);

  // Real non-JAMB Master Schedule lesson on Tuesday P1 still blocks and names Master Schedule
  const realMasterGrid: TimetableGrid = {
    SS3A2: {
      1: {
        0: { subjectId: 'JENG', teacherId: 'SYSTEM' },
      },
    },
  };
  const vRealClash = validateJambAssignment({
    candidate: {
      jambSubjectId: 'j_chem',
      isShared: false,
      classIds: ['SS3A2'],
      teacherIds: [],
      day: 1,
      period: 0,
    },
    config: { ...ACTIVE_CONFIG, days: [0, 1, 2, 3, 4] },
    jambSubjects: JAMB_SUBJECTS,
    existingAssignments: [],
    regularGrid: realMasterGrid,
    classes: CLASSES,
    teachers: [],
  });
  assert.equal(vRealClash.valid, false);
  assert.equal(vRealClash.errors[0]?.kind, 'CLASS_REGULAR_CLASH');
  assert.match(vRealClash.errors[0]?.message || '', /Master Schedule/);
});


