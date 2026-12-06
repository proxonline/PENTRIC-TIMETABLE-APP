import assert from 'node:assert';
import crypto from 'node:crypto';
import {
  ALL_CLASSES,
  ALL_SUBJECTS,
  DAYS,
  JSS_SUBJECTS,
  SSS_BC_SUBJECTS,
  SSS_SCIENCE_SUBJECTS,
  TIMETABLE_CONFIG,
} from '../constants';
import {
  Availability,
  Class,
  ExamSession,
  OptimizationGoal,
  Subject,
  SwapRequest,
  Teacher,
  TimetableGrid,
} from '../types';
import {
  getEligibleSubjectsForClass,
  isSubjectEligibleForClass,
  isTeacherQualifiedForSubject,
  resolveMaxPerDay,
} from '../services/curriculum_eligibility';
import {
  checkTeacherBusyAtSlot,
  findTimetableClashes,
  hasCellMultipleSubjects,
  validateAutomatedSwap,
} from '../services/clashDetection';
import { bindTeacherToTimetableGrid } from '../services/teacherAutoBind';
import {
  calculateClassFeasibility,
  detectExamConflicts,
  detectGridConflicts,
  generateTimetable,
  validateTimetable,
} from '../services/generator';
import { ConstraintSolver } from '../services/constraint_solver';
import { EvenRandomSolver } from '../services/even_random_solver';
import { buildConflictAnalyticsData } from '../services/conflictAnalytics';
import {
  buildTeacherScheduleSummary,
  formatSwapRequestSummary,
  resolveTaughtSubjectsSummary,
} from '../services/teacherDashboardUtils';

const BASE_URL = process.env.STRESS_BASE_URL || 'http://127.0.0.1:3000';
const DEV_PASS = 'proxonline26';

interface FailureRecord {
  suite: string;
  iteration: number;
  message: string;
}

const failures: FailureRecord[] = [];
const timings: Record<string, number[]> = {};

function recordTiming(bucket: string, ms: number) {
  if (!timings[bucket]) timings[bucket] = [];
  timings[bucket].push(ms);
}

function fail(suite: string, iteration: number, message: string) {
  failures.push({ suite, iteration, message });
  if (failures.length <= 25) {
    console.error(`  [FAIL] ${suite} #${iteration}: ${message}`);
  }
}

function buildRealisticFaculty(seed = 0): Teacher[] {
  // Build a realistic 34-teacher school faculty covering all JSS, SSS Science, and SSS BC subjects
  // with varied availability, preferences, and class assignments so zero single-teacher >38 overload happens.
  const teachers: Teacher[] = [];
  const makeAvail = (idx: number): Record<number, Record<number, Availability>> => {
    const av: Record<number, Record<number, Availability>> = {};
    for (let d = 0; d < 5; d++) {
      av[d] = {};
      for (let p = 0; p < 8; p++) {
        const r = (idx * 7 + d * 13 + p * 5 + seed) % 29;
        if (r === 0 && !(d === 4 && p >= 6)) {
          av[d][p] = Availability.UNAVAILABLE;
        } else if (r <= 2) {
          av[d][p] = Availability.AVOID;
        } else if (r <= 6) {
          av[d][p] = Availability.PREFER;
        } else {
          av[d][p] = Availability.AVAILABLE;
        }
      }
    }
    return av;
  };

  const jssClasses = ALL_CLASSES.filter(c => c.category === 'JSS').map(c => c.id); // 11 classes
  const sciClasses = ALL_CLASSES.filter(c => c.category === 'SSS_SCIENCE').map(c => c.id); // 11 classes
  const bcClasses = ALL_CLASSES.filter(c => c.category === 'SSS_BC').map(c => c.id); // 3 classes

  let idx = 1;
  const addTeacher = (name: string, subjectsTaught: string[], assignedClasses: string[]) => {
    const id = `stress_t_${idx}`;
    teachers.push({
      id,
      name,
      username: `stress_u_${idx}`,
      password: 'StressPassword1!',
      recoveryCode: `REC${idx}`,
      subjectsTaught,
      assignedClasses,
      availability: makeAvail(idx),
      isCompleted: true,
      isApproved: true,
      approvalStatus: 'APPROVED',
      schoolId: 'ota_total_academy',
    });
    idx++;
  };

  // JSS Math (11*5=55 -> 2 teachers), JSS Eng (55 -> 2 teachers)
  addTeacher('JSS Math 1', ['math_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS Math 2', ['math_jss'], jssClasses.slice(6));
  addTeacher('JSS Eng 1', ['eng_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS Eng 2', ['eng_jss'], jssClasses.slice(6));

  // JSS 3-period subjects (each 11*3=33 -> 1 or 2 teachers for headroom)
  addTeacher('JSS Basic Sci', ['bst_jss', 'phe_jss'], jssClasses); // Wait: 33+22=55 -> split!
  teachers.pop();
  idx--;
  addTeacher('JSS Basic Sci', ['bst_jss'], jssClasses);
  addTeacher('JSS Livestock', ['lvf_jss'], jssClasses);
  addTeacher('JSS Social Stud', ['scs_jss'], jssClasses);
  addTeacher('JSS Business', ['bus_jss'], jssClasses);
  addTeacher('JSS DGT & PHE 1', ['dgt_jss', 'phe_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS DGT & PHE 2', ['dgt_jss', 'phe_jss'], jssClasses.slice(6));
  addTeacher('JSS Languages', ['yor_jss', 'fren_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS Languages 2', ['yor_jss', 'fren_jss'], jssClasses.slice(6));
  addTeacher('JSS Nat Values & IRS', ['nati_jss', 'irs_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS Nat Values & IRS 2', ['nati_jss', 'irs_jss'], jssClasses.slice(6));
  addTeacher('JSS Arts & Hist & Arab', ['cca_jss', 'his_jss', 'arab_jss'], jssClasses.slice(0, 6));
  addTeacher('JSS Arts & Hist & Arab 2', ['cca_jss', 'his_jss', 'arab_jss'], jssClasses.slice(6));

  // SSS Math (14 classes * 5 = 70 -> 3 teachers across sci + bc)
  addTeacher('SSS Math 1', ['math_sci', 'math_bc'], sciClasses.slice(0, 5));
  addTeacher('SSS Math 2', ['math_sci', 'math_bc'], sciClasses.slice(5, 10));
  addTeacher('SSS Math 3', ['math_sci', 'math_bc'], [...sciClasses.slice(10), ...bcClasses]);

  // SSS Eng (14 classes * 5 = 70 -> 3 teachers)
  addTeacher('SSS Eng 1', ['eng_sci', 'eng_bc'], sciClasses.slice(0, 5));
  addTeacher('SSS Eng 2', ['eng_sci', 'eng_bc'], sciClasses.slice(5, 10));
  addTeacher('SSS Eng 3', ['eng_sci', 'eng_bc'], [...sciClasses.slice(10), ...bcClasses]);

  // SSS Civic (14 * 2 = 28 -> 1 teacher)
  addTeacher('SSS Civic', ['civ_sci', 'civ_bc'], [...sciClasses, ...bcClasses]);

  // SSS Science (11 classes each: 55 periods for Phy/Chem/Bio -> 2 teachers each; 44 for Fur/TD -> 2 teachers; 33 for DGT -> 1-2)
  addTeacher('Physics 1', ['phy_sci'], sciClasses.slice(0, 6));
  addTeacher('Physics 2', ['phy_sci'], sciClasses.slice(6));
  addTeacher('Chemistry 1', ['che_sci'], sciClasses.slice(0, 6));
  addTeacher('Chemistry 2', ['che_sci'], sciClasses.slice(6));
  addTeacher('Biology 1', ['bio_sci'], sciClasses.slice(0, 6));
  addTeacher('Biology 2', ['bio_sci'], sciClasses.slice(6));
  addTeacher('Further Math 1', ['fur_sci'], sciClasses.slice(0, 6));
  addTeacher('Further Math 2', ['fur_sci'], sciClasses.slice(6));
  addTeacher('Tech Draw 1', ['td_sci'], sciClasses.slice(0, 6));
  addTeacher('Tech Draw 2', ['td_sci'], sciClasses.slice(6));
  addTeacher('SSS DGT 1', ['dgt_sci', 'dgt_bc'], [...sciClasses.slice(0, 6), ...bcClasses]);
  addTeacher('SSS DGT 2', ['dgt_sci', 'dgt_bc'], sciClasses.slice(6));

  // SSS BC (3 classes: 3*4=12 max per subject -> 2 teachers handling BC suite cleanly)
  addTeacher('BC Humanities 1', ['lit_bc', 'gov_bc', 'yor_bc'], bcClasses);
  addTeacher('BC Commerce 1', ['eco_bc', 'acc_bc', 'com_bc', 'str_bc', 'bk_bc'], bcClasses);

  return teachers;
}

function randomInt(max: number): number {
  return Math.floor(Math.random() * max);
}

function pickRandom<T>(arr: T[]): T {
  return arr[randomInt(arr.length)];
}

async function runPhase1EngineStress() {
  console.log('\n=======================================================');
  console.log('PHASE 1: IN-PROCESS ENGINE & SCHOOL LOGIC STRESS (1,000x)');
  console.log('=======================================================');

  // 1A. Curriculum Eligibility, Stream Isolation & Feasibility (1,000 iterations)
  console.log('1A. Curriculum Eligibility & Feasibility Preflight (1,000 iterations)...');
  const tStart1A = Date.now();
  for (let i = 0; i < 1000; i++) {
    const classSubsetCount = 1 + (i % ALL_CLASSES.length);
    const subsetClasses = ALL_CLASSES.slice(0, classSubsetCount);
    const teachers = i % 5 === 0 ? [] : buildRealisticFaculty(i);
    const report = calculateClassFeasibility(subsetClasses, ALL_SUBJECTS, teachers, undefined, {
      goal: i % 2 === 0 ? 'BALANCED' : 'TEACHER_FRIENDLY',
      forceSinglePeriods: true,
      distributionMode: i % 3 === 0 ? 'EVEN_RANDOM' : 'CORE_MORNING',
    });
    if (!report.allClassesFeasible) {
      fail('1A Feasibility', i, `Expected baseline feasible, got overallocated=${report.overallocatedClasses.length}`);
    }

    const cls = ALL_CLASSES[i % ALL_CLASSES.length];
    const eligible = getEligibleSubjectsForClass(cls, ALL_SUBJECTS, true);
    const total = eligible.reduce((s, sub) => s + (sub.defaultPeriodCount || sub.periodsPerWeek || 0), 0);
    if (total !== 38) {
      fail('1A CurriculumSum', i, `${cls.id} curriculum sum is ${total}, expected 38`);
    }
    if (/SS\d+A\d*/i.test(cls.id)) {
      const leaked = eligible.filter(s => ['eco_bc', 'yor_bc', 'acc_bc', 'com_bc', 'gov_bc', 'lit_bc'].includes(s.id));
      if (leaked.length > 0) fail('1A StreamLeak', i, `Science class ${cls.id} leaked BC subjects: ${leaked.map(s => s.id)}`);
    }
    if (cls.id.includes('BC')) {
      const leaked = eligible.filter(s => ['phy_sci', 'che_sci', 'bio_sci', 'fur_sci', 'td_sci'].includes(s.id));
      if (leaked.length > 0) fail('1A StreamLeak', i, `BC class ${cls.id} leaked Science subjects: ${leaked.map(s => s.id)}`);
    }
    const geoSub: Subject = {
      id: 'geog_test',
      name: 'Geography',
      code: 'GEOG',
      category: 'SSS_SCIENCE',
      level: 'SENIOR',
      stream: 'SCIENCE',
      isCore: false,
      defaultPeriodCount: 3,
    };
    if (isSubjectEligibleForClass(geoSub, cls, true)) {
      fail('1A GeoExclusion', i, `Geography leaked into OTA class ${cls.id}`);
    }
    if (resolveMaxPerDay({ id: 'x', name: 'X', defaultPeriodCount: 5, category: 'ALL', isCore: true }) !== 2) {
      fail('1A resolveMaxPerDay', i, '5-period subject did not default to max 2/day');
    }
  }
  console.log(`  ✓ 1,000 curriculum & feasibility checks finished in ${Date.now() - tStart1A}ms`);

  // 1B. Full School Timetable Generation & Validation Stress
  // Let's benchmark and run 40 full 25-class solves (20 Brain 1 + 20 Brain 2) + 200 multi-class solves (2-6 classes) + 1,000 validations/conflict detections
  console.log('1B. Timetable Generation (Brain 1 & Brain 2) + Validation Stress...');
  const goals: OptimizationGoal[] = ['BALANCED', 'TEACHER_FRIENDLY', 'STUDENT_FRIENDLY'];
  const fullTeachers = buildRealisticFaculty(1);
  let sampleCleanGrid: TimetableGrid | null = null;
  let fullSolvePassed = 0;

  const tStart1B = Date.now();
  for (let i = 0; i < 40; i++) {
    const useBrain2 = i % 2 === 1;
    const isLayoutOnly = i % 10 === 9;
    const goal = goals[i % goals.length];
    const faculty = isLayoutOnly ? [] : buildRealisticFaculty(i);
    // Inject a manual lock on even runs
    const existingGrid: TimetableGrid | undefined = i % 4 === 0
      ? {
          JS1A: {
            0: {
              0: {
                subjectId: 'math_jss',
                teacherId: faculty[0]?.id || '',
                teacherIds: faculty[0]?.id ? [faculty[0].id] : [],
                isManual: true,
                classId: 'JS1A',
              },
            },
          },
        }
      : undefined;

    const t0 = Date.now();
    const res = await generateTimetable(
      faculty,
      ALL_CLASSES,
      ALL_SUBJECTS,
      goal,
      () => {},
      {
        goal,
        forceSinglePeriods: true,
        preserveManualEdits: !!existingGrid,
        distributionMode: useBrain2 ? 'EVEN_RANDOM' : 'CORE_MORNING',
        classLayoutOnly: isLayoutOnly,
        style: {
          allowMorningDoubles: false,
          heavySubjectLimitPerDay: 2,
          scienceConsecutiveAllowed: false,
          fridayRelaxation: i % 3 === 0,
        },
      },
      existingGrid
    );
    const dt = Date.now() - t0;
    recordTiming(useBrain2 ? 'full_solve_brain2' : 'full_solve_brain1', dt);

    const clashes = findTimetableClashes(res.timetable, ALL_CLASSES, faculty, ALL_SUBJECTS);
    if (clashes.hasClashes) {
      fail('1B FullSolveClash', i, `Clashes found (${useBrain2 ? 'Brain2' : 'Brain1'}): ${clashes.summaryMessages[0]}`);
    }
    const validation = validateTimetable(res.timetable, ALL_CLASSES, ALL_SUBJECTS, faculty, isLayoutOnly, existingGrid);
    if (!validation.valid || !validation.rule1Satisfied || !validation.allClassesComplete) {
      fail(
        '1B FullSolveValidation',
        i,
        `${useBrain2 ? 'Brain2' : 'Brain1'} ${goal} layoutOnly=${isLayoutOnly}: valid=${validation.valid}, errors=${validation.errors.slice(0, 2).join(' | ')}`
      );
    } else {
      fullSolvePassed++;
    }
    if (!sampleCleanGrid && !isLayoutOnly && !clashes.hasClashes) {
      sampleCleanGrid = res.timetable;
    }
  }
  console.log(`  ✓ 40 full 25-class school solves finished in ${Date.now() - tStart1B}ms (passed: ${fullSolvePassed}/40)`);

  // Fast 200 multi-class randomized solves (Brain 1 & Brain 2) with tight unavailability & conflicting manual lock sanitization
  console.log('1C. 200 Multi-Class Constrained Solves + Unavailability + Lock Sanitization...');
  const tStart1C = Date.now();
  for (let i = 0; i < 200; i++) {
    const startIdx = (i * 3) % (ALL_CLASSES.length - 3);
    const sliceClasses = ALL_CLASSES.slice(startIdx, startIdx + 3);
    const useBrain2 = i % 2 === 0;
    const goal = goals[i % goals.length];
    const faculty = buildRealisticFaculty(i);

    // Inject conflicting manual locks on 2 classes for the same teacher on Tuesday P2 to test sanitization!
    const lockTeacher = faculty[0];
    const existingGrid: TimetableGrid | undefined =
      i % 5 === 0
        ? {
            [sliceClasses[0].id]: {
              1: {
                1: {
                  subjectId: getEligibleSubjectsForClass(sliceClasses[0], ALL_SUBJECTS)[0].id,
                  teacherId: lockTeacher.id,
                  teacherIds: [lockTeacher.id],
                  isManual: true,
                  classId: sliceClasses[0].id,
                },
              },
            },
            [sliceClasses[1].id]: {
              1: {
                1: {
                  subjectId: getEligibleSubjectsForClass(sliceClasses[1], ALL_SUBJECTS)[0].id,
                  teacherId: lockTeacher.id,
                  teacherIds: [lockTeacher.id],
                  isManual: true,
                  classId: sliceClasses[1].id,
                },
              },
            },
          }
        : undefined;

    const solver = useBrain2
      ? new EvenRandomSolver(
          faculty,
          sliceClasses,
          ALL_SUBJECTS,
          { goal, forceSinglePeriods: true, preserveManualEdits: !!existingGrid, distributionMode: 'EVEN_RANDOM' },
          existingGrid
        )
      : new ConstraintSolver(
          faculty,
          sliceClasses,
          ALL_SUBJECTS,
          { goal, forceSinglePeriods: true, preserveManualEdits: !!existingGrid },
          existingGrid
        );

    const t0 = Date.now();
    const res = await solver.solve();
    recordTiming(useBrain2 ? 'mini_solve_brain2' : 'mini_solve_brain1', Date.now() - t0);

    const clashes = findTimetableClashes(res.grid, sliceClasses, faculty, ALL_SUBJECTS);
    if (clashes.hasClashes) {
      fail('1C MiniSolveClash', i, `Clash detected: ${clashes.summaryMessages[0]}`);
    }

    // Verify no teacher was placed in their UNAVAILABLE slot
    for (const c of sliceClasses) {
      for (let d = 0; d < 5; d++) {
        for (let p = 0; p < 8; p++) {
          const cell = res.grid[c.id]?.[d]?.[p];
          if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
          const tid = cell.teacherId;
          if (tid) {
            const tObj = faculty.find(t => t.id === tid);
            if (tObj?.availability?.[d]?.[p] === Availability.UNAVAILABLE) {
              fail('1C UnavailViolation', i, `Teacher ${tid} placed in UNAVAILABLE ${DAYS[d]} P${p + 1}`);
            }
          }
        }
      }
      // Friday P7-P8 must be WORSHIP
      if (res.grid[c.id]?.[4]?.[6]?.subjectId !== 'WORSHIP' || res.grid[c.id]?.[4]?.[7]?.subjectId !== 'WORSHIP') {
        fail('1C WorshipViolation', i, `Class ${c.id} missing Friday P7/P8 WORSHIP`);
      }
    }
  }
  console.log(`  ✓ 200 multi-class constrained solves finished in ${Date.now() - tStart1C}ms`);

  // 1D. 1,000 Clash Detection, Validation, Swap Guard & Exam Conflict Iterations
  console.log('1D. 1,000 Clash Detection, Swap Guard, Grid Conflict & Exam Conflict Iterations...');
  const baseGrid = sampleCleanGrid || (await generateTimetable(fullTeachers, ALL_CLASSES, ALL_SUBJECTS, 'BALANCED', () => {}, { goal: 'BALANCED', forceSinglePeriods: true })).timetable;
  const tStart1D = Date.now();
  for (let i = 0; i < 1000; i++) {
    const mode = i % 6;
    // Deep clone only a small slice or mutate-and-restore on a cloned grid
    const testGrid: TimetableGrid = {};
    const cIds = ALL_CLASSES.slice(0, 6).map(c => c.id);
    for (const cId of cIds) {
      testGrid[cId] = JSON.parse(JSON.stringify(baseGrid[cId] || {}));
    }

    const d = i % 4; // Mon-Thu
    const p = (i * 3) % 8;

    if (mode === 0) {
      // Clean slice check
      const rep = findTimetableClashes(testGrid, ALL_CLASSES.slice(0, 6), fullTeachers, ALL_SUBJECTS);
      if (rep.hasClashes) fail('1D CleanClashCheck', i, `False positive clash: ${rep.summaryMessages[0]}`);
      const val = validateTimetable(testGrid, ALL_CLASSES.slice(0, 6), ALL_SUBJECTS, fullTeachers);
      if (!val.valid) fail('1D CleanValidate', i, `False positive error: ${val.errors[0]}`);
    } else if (mode === 1) {
      // Interclash injection (same teacher in two classes at same d, p)
      const sharedTid = fullTeachers[i % fullTeachers.length].id;
      testGrid[cIds[0]][d][p] = { subjectId: 'math_jss', teacherId: sharedTid, teacherIds: [sharedTid], classId: cIds[0] };
      testGrid[cIds[1]][d][p] = { subjectId: 'math_jss', teacherId: sharedTid, teacherIds: [sharedTid], classId: cIds[1] };
      const rep = findTimetableClashes(testGrid, ALL_CLASSES.slice(0, 6), fullTeachers, ALL_SUBJECTS);
      if (!rep.hasClashes || rep.interclashes.length === 0) {
        fail('1D InterclashDetect', i, 'Missed injected Interclash');
      }
      const busy = checkTeacherBusyAtSlot(testGrid, sharedTid, d, p, cIds[2], ALL_CLASSES);
      if (!busy.busy || busy.conflictingClassIds.length < 2) {
        fail('1D BusyCheck', i, 'checkTeacherBusyAtSlot missed double-booked teacher');
      }
    } else if (mode === 2) {
      // Extraclash multi-teacher
      testGrid[cIds[0]][d][p] = {
        subjectId: 'math_jss',
        teacherId: fullTeachers[0].id,
        teacherIds: [fullTeachers[0].id, fullTeachers[1].id],
        classId: cIds[0],
      };
      const rep = findTimetableClashes(testGrid, ALL_CLASSES.slice(0, 6), fullTeachers, ALL_SUBJECTS);
      if (rep.extraclashMultiTeacher.length === 0) {
        fail('1D ExtraTeacherDetect', i, 'Missed multi-teacher Extraclash');
      }
    } else if (mode === 3) {
      // Extraclash multi-subject (array cell)
      (testGrid[cIds[0]][d] as any)[p] = [
        { subjectId: 'math_jss', teacherId: fullTeachers[0].id },
        { subjectId: 'eng_jss', teacherId: fullTeachers[2].id },
      ];
      if (!hasCellMultipleSubjects(testGrid[cIds[0]][d][p])) {
        fail('1D MultiSubDetect', i, 'hasCellMultipleSubjects missed array cell');
      }
      const rep = findTimetableClashes(testGrid, ALL_CLASSES.slice(0, 6), fullTeachers, ALL_SUBJECTS);
      if (rep.extraclashMultiSubject.length === 0) {
        fail('1D ExtraSubDetect', i, 'Missed multi-subject Extraclash');
      }
    } else if (mode === 4) {
      // Swap guard test (Worship blocked + conflicting teacher blocked)
      const worshipSwap = validateAutomatedSwap(
        testGrid,
        { targetClassId: cIds[0], targetDay: 4, targetPeriod: 6, offerClassId: cIds[1], offerDay: 0, offerPeriod: 0 },
        ALL_CLASSES,
        fullTeachers,
        ALL_SUBJECTS
      );
      if (worshipSwap.valid) fail('1D WorshipSwapBlock', i, 'Allowed swap on Friday Worship slot');

      // Force teacher T1 in offerClassId at targetDay/targetPeriod AND in cIds[2] at targetDay/targetPeriod -> swapping creates Interclash
      const tA = 'swap_ta';
      const tB = 'swap_tb';
      testGrid[cIds[0]][0][0] = { subjectId: 'math_jss', teacherId: tA, teacherIds: [tA], classId: cIds[0] };
      testGrid[cIds[1]][0][1] = { subjectId: 'eng_jss', teacherId: tB, teacherIds: [tB], classId: cIds[1] };
      testGrid[cIds[2]][0][0] = { subjectId: 'bst_jss', teacherId: tB, teacherIds: [tB], classId: cIds[2] };
      const clashSwap = validateAutomatedSwap(
        testGrid,
        { targetClassId: cIds[0], targetDay: 0, targetPeriod: 0, offerClassId: cIds[1], offerDay: 0, offerPeriod: 1 },
        ALL_CLASSES,
        fullTeachers,
        ALL_SUBJECTS
      );
      if (clashSwap.valid) fail('1D SwapInterclashBlock', i, 'Allowed swap that creates an Interclash');
    } else {
      // Room clash + Exam conflict detection
      testGrid[cIds[0]][d][p] = { subjectId: 'math_jss', teacherId: fullTeachers[0].id, teacherIds: [fullTeachers[0].id], roomId: 'rm1', classId: cIds[0] };
      testGrid[cIds[1]][d][p] = { subjectId: 'eng_jss', teacherId: fullTeachers[2].id, teacherIds: [fullTeachers[2].id], roomId: 'rm1', classId: cIds[1] };
      const gridConf = detectGridConflicts(testGrid, ALL_CLASSES.slice(0, 6), ALL_SUBJECTS, fullTeachers);
      if (!gridConf.some(c => c.category === 'ROOM_CLASH')) {
        fail('1D RoomClashDetect', i, 'Missed room double-booking');
      }
      const exams: ExamSession[] = [
        { id: 'e1', subjectId: 'math_jss', classId: 'JS1A', date: '2026-12-10', startTime: '09:00', endTime: '11:00', roomId: 'rm3', supervisorTeacherId: 'stress_t_1' },
        { id: 'e2', subjectId: 'eng_jss', classId: 'JS1B', date: '2026-12-10', startTime: '10:00', endTime: '12:00', roomId: 'rm3', supervisorTeacherId: 'stress_t_1' },
      ];
      const examConf = detectExamConflicts(exams);
      if (examConf.length < 2) fail('1D ExamClashDetect', i, `Expected >=2 exam clashes, got ${examConf.length}`);
    }
  }
  console.log(`  ✓ 1,000 clash, swap guard & exam checks finished in ${Date.now() - tStart1D}ms`);

  // 1E. 1,000 Teacher Auto-Bind Stress Iterations
  console.log('1E. 1,000 Teacher Auto-Bind Safety & Stream Enforcement Iterations...');
  const tStart1E = Date.now();
  // Create a fresh layout-only grid (unassigned teachers) for JS1A..SS1BC subset
  const layoutClasses = [ALL_CLASSES[0], ALL_CLASSES[1], ALL_CLASSES[11], ALL_CLASSES[22]]; // JS1A, JS1B, SS1A1, SS1BC
  const layoutGridRes = await generateTimetable([], layoutClasses, ALL_SUBJECTS, 'BALANCED', () => {}, { goal: 'BALANCED', forceSinglePeriods: true, classLayoutOnly: true });
  const baseLayoutGrid = layoutGridRes.timetable;

  for (let i = 0; i < 1000; i++) {
    const mode = i % 5;
    if (mode === 0) {
      // Pending / Rejected / Disabled / Incomplete teachers MUST NEVER bind
      const blockedTeacher: Teacher & { isDisabled?: boolean } = {
        id: `blocked_${i}`,
        name: 'Blocked Staff',
        username: `blocked_${i}`,
        recoveryCode: 'R1',
        subjectsTaught: ['math_jss', 'eng_jss'],
        assignedClasses: ['JS1A', 'JS1B'],
        availability: {},
        isCompleted: i % 2 === 0 ? false : true,
        isApproved: i % 2 === 0 ? false : true,
        approvalStatus: i % 4 === 0 ? 'PENDING' : 'REJECTED',
        isDisabled: i % 3 === 0,
      };
      const res = bindTeacherToTimetableGrid({ teacher: blockedTeacher, grid: baseLayoutGrid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      if (res.updated || res.boundSlotsCount > 0) {
        fail('1E BlockedAutoBind', i, `Blocked/unapproved teacher bound ${res.boundSlotsCount} slots`);
      }
    } else if (mode === 1) {
      // Bind Math teacher across JS1A and JS1B: must NEVER double-book at same (d,p)!
      const mathT: Teacher = {
        id: `auto_math_${i}`,
        name: 'Auto Math',
        username: `am_${i}`,
        recoveryCode: 'R2',
        subjectsTaught: ['MATH'], // legacy code matching
        assignedClasses: ['JS1A', 'JS1B'],
        availability: { 0: { [i % 6]: Availability.UNAVAILABLE } },
        isCompleted: true,
        isApproved: true,
        approvalStatus: 'APPROVED',
      };
      const res = bindTeacherToTimetableGrid({ teacher: mathT, grid: baseLayoutGrid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      const clashes = findTimetableClashes(res.grid, layoutClasses, [mathT], ALL_SUBJECTS);
      if (clashes.hasClashes) {
        fail('1E AutoBindClash', i, `Auto-bind introduced clash: ${clashes.summaryMessages[0]}`);
      }
      // Check unavailable slot respected
      for (const cId of ['JS1A', 'JS1B']) {
        const cell = res.grid[cId]?.[0]?.[i % 6];
        if (cell && (cell.teacherId === mathT.id || cell.teacherIds?.includes(mathT.id))) {
          fail('1E AutoBindUnavail', i, 'Auto-bind assigned teacher during UNAVAILABLE slot');
        }
      }
    } else if (mode === 2) {
      // Extraclash prevention: bind 2nd teacher to already-bound grid -> must NOT share already occupied slots
      const t1: Teacher = {
        id: 't_first',
        name: 'First',
        username: 'f1',
        recoveryCode: 'R1',
        subjectsTaught: ['math_jss'],
        assignedClasses: ['JS1A'],
        availability: {},
        isCompleted: true,
        isApproved: true,
        approvalStatus: 'APPROVED',
      };
      const t2: Teacher = {
        id: 't_second',
        name: 'Second',
        username: 's2',
        recoveryCode: 'R2',
        subjectsTaught: ['math_jss'],
        assignedClasses: ['JS1A'],
        availability: {},
        isCompleted: true,
        isApproved: true,
        approvalStatus: 'APPROVED',
      };
      const r1 = bindTeacherToTimetableGrid({ teacher: t1, grid: baseLayoutGrid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      const r2 = bindTeacherToTimetableGrid({ teacher: t2, grid: r1.grid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      if (r2.updated || r2.boundSlotsCount > 0) {
        fail('1E AutoBindExtraclash', i, '2nd teacher overwrote or co-bound already assigned slots');
      }
    } else if (mode === 3) {
      // Stream isolation: BC teacher with Science class mistakenly listed MUST NOT bind BC subjects into Science class
      const streamT: Teacher = {
        id: `t_stream_${i}`,
        name: 'BC Teacher',
        username: 'bc1',
        recoveryCode: 'R3',
        subjectsTaught: ['eco_bc', 'yor_bc'],
        assignedClasses: ['SS1A1', 'SS1BC'],
        availability: {},
        isCompleted: true,
        isApproved: true,
        approvalStatus: 'APPROVED',
      };
      const res = bindTeacherToTimetableGrid({ teacher: streamT, grid: baseLayoutGrid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      if (res.claimedClasses.includes('SS1A1')) {
        fail('1E AutoBindStreamLeak', i, 'BC teacher bound slots in Science class SS1A1');
      }
    } else {
      // Per-class classSubjects specialization
      const specT: Teacher = {
        id: `t_spec_${i}`,
        name: 'Specialist',
        username: 'sp1',
        recoveryCode: 'R4',
        subjectsTaught: ['phy_sci', 'che_sci'],
        assignedClasses: ['SS1A1'],
        classSubjects: { SS1A1: ['phy_sci'] },
        availability: {},
        isCompleted: true,
        isApproved: true,
        approvalStatus: 'APPROVED',
      };
      const res = bindTeacherToTimetableGrid({ teacher: specT, grid: baseLayoutGrid, subjects: ALL_SUBJECTS, classes: layoutClasses });
      for (let d = 0; d < 5; d++) {
        for (let p = 0; p < 8; p++) {
          const cell = res.grid['SS1A1']?.[d]?.[p];
          if (cell?.teacherId === specT.id && cell.subjectId !== 'phy_sci') {
            fail('1E ClassSubjectsRespect', i, `Bound non-selected subject ${cell.subjectId} instead of phy_sci`);
          }
        }
      }
    }
  }
  console.log(`  ✓ 1,000 teacher auto-bind checks finished in ${Date.now() - tStart1E}ms`);

  // 1F. 1,000 D3 Conflict Analytics + Teacher Dashboard Summary Stress
  console.log('1F. 1,000 Conflict Analytics & Teacher Dashboard Summary Iterations...');
  const tStart1F = Date.now();
  for (let i = 0; i < 1000; i++) {
    if (i % 10 === 0) {
      const emptyAna = buildConflictAnalyticsData(null, ALL_CLASSES, fullTeachers, ALL_SUBJECTS);
      if (emptyAna.hasGrid || emptyAna.totalIssues !== 0) {
        fail('1F EmptyAnalytics', i, 'Empty analytics should report hasGrid=false and 0 issues');
      }
      continue;
    }

    const sliceGrid: TimetableGrid = {
      JS1A: JSON.parse(JSON.stringify(baseGrid.JS1A || {})),
      JS1B: JSON.parse(JSON.stringify(baseGrid.JS1B || {})),
    };
    const d = i % 4;
    const p = i % 7;
    if (i % 3 === 0) {
      sliceGrid.JS1A[d][p] = { subjectId: 'math_jss', teacherId: fullTeachers[0].id, teacherIds: [fullTeachers[0].id], classId: 'JS1A' };
      sliceGrid.JS1B[d][p] = { subjectId: 'math_jss', teacherId: fullTeachers[0].id, teacherIds: [fullTeachers[0].id], classId: 'JS1B' };
    }
    if (i % 4 === 0) {
      sliceGrid.JS1A[d][(p + 1) % 8] = {
        subjectId: 'eng_jss',
        teacherId: fullTeachers[2].id,
        teacherIds: [fullTeachers[2].id, fullTeachers[3].id],
        classId: 'JS1A',
      };
    }

    const ana = buildConflictAnalyticsData(sliceGrid, ALL_CLASSES.slice(0, 2), fullTeachers, ALL_SUBJECTS);
    const sumDayCrit = ana.byDay.reduce((s, r) => s + r.critical, 0);
    const sumPerCrit = ana.byPeriod.reduce((s, r) => s + r.totalCritical, 0);
    if (sumDayCrit !== ana.totalCritical || sumPerCrit !== ana.totalCritical) {
      fail('1F AnalyticsInvariant', i, `Invariant mismatch: day=${sumDayCrit}, per=${sumPerCrit}, total=${ana.totalCritical}`);
    }

    const teacher = fullTeachers[i % fullTeachers.length];
    const weekdayDate = new Date(2026, 11, 7 + (i % 7)); // covers weekdays + Sat/Sun
    const dash = buildTeacherScheduleSummary({
      teacher,
      grid: baseGrid,
      configuredSubjects: ALL_SUBJECTS,
      configuredClasses: ALL_CLASSES,
      currentDate: weekdayDate,
    });
    if (Number.isNaN(dash.totalPeriods) || dash.dailyBreakdown.length !== 5) {
      fail('1F TeacherDash', i, 'Invalid TeacherScheduleSummary output');
    }
    const taught = resolveTaughtSubjectsSummary({
      teacher,
      configuredSubjects: ALL_SUBJECTS,
      configuredClasses: ALL_CLASSES,
      grid: baseGrid,
    });
    if (!Array.isArray(taught)) fail('1F TaughtSubs', i, 'resolveTaughtSubjectsSummary failed');

    const swapReq: SwapRequest = {
      id: `sw_${i}`,
      teacherId: teacher.id,
      teacherName: teacher.name,
      type: 'AUTOMATED_SWAP',
      details: 'swap',
      status: 'PENDING',
      timestamp: Date.now(),
      requestData: {
        targetClassId: 'JS1A',
        targetDay: 0,
        targetPeriod: 0,
        targetSubjectId: 'math_jss',
        targetTeacherId: fullTeachers[1].id,
        offerClassId: 'JS1B',
        offerDay: 1,
        offerPeriod: 2,
        offerSubjectId: 'eng_jss',
      },
    };
    const swapText = formatSwapRequestSummary(swapReq, ALL_SUBJECTS, ALL_CLASSES, fullTeachers);
    if (!swapText.includes('Swap ')) fail('1F SwapSummary', i, 'Swap summary malformed');
  }
  console.log(`  ✓ 1,000 analytics & dashboard checks finished in ${Date.now() - tStart1F}ms`);

  return baseGrid;
}

async function apiJson(path: string, options?: RequestInit): Promise<{ status: number; data: any; ms: number }> {
  const t0 = Date.now();
  const res = await fetch(`${BASE_URL}${path}`, options);
  const ms = Date.now() - t0;
  let data: any = null;
  try {
    data = await res.json();
  } catch {}
  return { status: res.status, data, ms };
}

async function runPool<T>(items: T[], concurrency: number, fn: (item: T, idx: number) => Promise<void>) {
  let cursor = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

async function runPhase2LiveServerStress(cleanFullGrid: TimetableGrid) {
  console.log('\n=======================================================');
  console.log('PHASE 2: LIVE SERVER & FULL SCHOOL WORKLOAD (1,100+ HTTP)');
  console.log('=======================================================');

  // Verify server health first
  const health = await apiJson('/api/health');
  if (health.status !== 200 || health.data?.status !== 'ok') {
    throw new Error(`Server is not healthy at ${BASE_URL}: status=${health.status}`);
  }

  // 2A. Admin login & publish a full 25-class clean timetable
  const loginRes = await apiJson('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin123', role: 'ADMIN' }),
  });
  if (loginRes.status !== 200 || !loginRes.data?.token) {
    throw new Error(`Admin login failed: ${loginRes.status} ${JSON.stringify(loginRes.data)}`);
  }
  const adminToken: string = loginRes.data.token;
  const adminHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${adminToken}`,
  };

  // Seed 15 realistic school teachers (without calling external mail APIs) via /api/sync/update + approve/profile
  console.log('2A. Seeding 15 realistic faculty via /api/teachers/:id/profile & publishing 25-class schedule...');
  const faculty = buildRealisticFaculty(7).slice(0, 15);
  const teacherTokens: Record<string, string> = {};

  // Use admin profile update to create 15 approved faculty cleanly in batches of 5 (stresses transactional Firestore writes!)
  await runPool(faculty, 5, async (t, i) => {
    const res = await apiJson(`/api/teachers/${t.id}/profile`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: t.name,
        contactEmail: `stress_${t.id}@testschool.local`,
        isCompleted: true,
        assignedClasses: t.assignedClasses,
        subjectsTaught: t.subjectsTaught,
        availability: t.availability,
      }),
    });
    recordTiming('http_teacher_profile_seed', res.ms);
    if (res.status !== 200 || !res.data?.success) {
      fail('2A SeedProfile', i, `status=${res.status} err=${JSON.stringify(res.data)}`);
    }
  });

  // Set passwords & recovery codes for the first 5 teachers via /api/sync/update, then log them in
  const testTeachers = faculty.slice(0, 5);
  for (let i = 0; i < testTeachers.length; i++) {
    const t = testTeachers[i];
    const updRes = await apiJson('/api/sync/update', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        key: 'ota_teachers_v3',
        item_id: t.id,
        data: {
          ...t,
          username: t.username,
          password: '  FacultyPass2026!  ', // intentional leading/trailing spaces
          recoveryCode: `RC${i}TEST`,
          calendarToken: `cal_stress_${i}`,
          isApproved: true,
          approvalStatus: 'APPROVED',
        },
      }),
    });
    if (updRes.status !== 200) {
      fail('2A SetTeacherCreds', i, `status=${updRes.status}`);
    }
  }

  // Publish full 25-class schedule
  const pubRes = await apiJson('/api/timetable/publish', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      timetable: cleanFullGrid,
      baseRevisionId: 0,
      force: true,
      publisher: 'Stress Admin',
    }),
  });
  recordTiming('http_publish_full', pubRes.ms);
  if (pubRes.status !== 200 || !pubRes.data?.success) {
    throw new Error(`Full timetable publish failed: ${pubRes.status} ${JSON.stringify(pubRes.data)}`);
  }
  let currentRevisionId = pubRes.data.revisionId;
  if (currentRevisionId <= 1) {
    const pubRes2 = await apiJson('/api/timetable/publish', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        timetable: cleanFullGrid,
        baseRevisionId: currentRevisionId,
        publisher: 'Stress Admin',
      }),
    });
    if (pubRes2.status !== 200 || !pubRes2.data?.success) {
      throw new Error(`Follow-up publish failed: ${pubRes2.status} ${JSON.stringify(pubRes2.data)}`);
    }
    currentRevisionId = pubRes2.data.revisionId;
  }
  console.log(`  ✓ Published 25-class schedule (Rev #${currentRevisionId}) in ${pubRes.ms}ms`);

  // Check teacher login with exact untrimmed password + concurrent logins
  await runPool(testTeachers, 5, async (t, i) => {
    const lRes = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: t.username, password: '  FacultyPass2026!  ', role: 'TEACHER' }),
    });
    recordTiming('http_teacher_login', lRes.ms);
    if (lRes.status !== 200 || !lRes.data?.token) {
      fail('2A TeacherLogin', i, `Teacher ${t.username} login failed: ${lRes.status} ${JSON.stringify(lRes.data)}`);
    } else {
      teacherTokens[t.id] = lRes.data.token;
    }
  });

  // 2B. Heavy Concurrent Read & Real-Time Polling Burst (600 concurrent HTTP requests)
  console.log('2B. Running 600 Concurrent School Traffic Requests (public timetable, sync/state, schools, health, ICS, approval-status, AI lightning)...');
  const readTasks = Array.from({ length: 600 }, (_, i) => i);
  const tStart2B = Date.now();
  await runPool(readTasks, 30, async (i) => {
    const kind = i % 8;
    if (kind === 0) {
      const r = await apiJson('/api/public/timetable');
      recordTiming('http_public_timetable', r.ms);
      if (r.status !== 200 || !r.data?.timetable) fail('2B PublicTimetable', i, `status=${r.status}`);
    } else if (kind === 1) {
      const r = await apiJson('/api/sync/state');
      recordTiming('http_sync_state_anon', r.ms);
      if (r.status !== 200 || JSON.stringify(r.data).includes('recoveryCode')) {
        fail('2B AnonSyncLeak', i, `status=${r.status}`);
      }
    } else if (kind === 2) {
      const tok = Object.values(teacherTokens)[i % Object.values(teacherTokens).length] || adminToken;
      const r = await apiJson('/api/sync/state', { headers: { Authorization: `Bearer ${tok}` } });
      recordTiming('http_sync_state_auth', r.ms);
      if (r.status !== 200 || !r.data?.keys) fail('2B AuthSyncState', i, `status=${r.status}`);
    } else if (kind === 3) {
      const r = await apiJson('/api/schools');
      recordTiming('http_schools', r.ms);
      if (r.status !== 200 || !Array.isArray(r.data?.schools)) fail('2B Schools', i, `status=${r.status}`);
    } else if (kind === 4) {
      const r = await apiJson('/api/ready');
      recordTiming('http_ready', r.ms);
      if (r.status !== 200 || r.data?.status !== 'ready') fail('2B Ready', i, `status=${r.status}`);
    } else if (kind === 5) {
      const tid = testTeachers[i % testTeachers.length]?.id || 'stress_t_1';
      const tok = `cal_stress_${i % testTeachers.length}`;
      const t0 = Date.now();
      const res = await fetch(`${BASE_URL}/api/calendar/${tid}/${tok}.ics`);
      const text = await res.text();
      recordTiming('http_ics_feed', Date.now() - t0);
      if (res.status !== 200 || !text.includes('BEGIN:VCALENDAR')) fail('2B ICSFeed', i, `status=${res.status}`);
    } else if (kind === 6) {
      const tid = testTeachers[i % testTeachers.length]?.id || 'stress_t_1';
      const r = await apiJson(`/api/auth/approval-status?teacherId=${tid}`);
      recordTiming('http_approval_status', r.ms);
      if (r.status !== 200 || r.data?.status !== 'APPROVED') fail('2B ApprovalStatus', i, `status=${r.status}`);
    } else {
      const r = await apiJson('/api/ai/analyze-timetable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level: i % 2 === 0 ? 'JUNIOR' : 'SENIOR', subjects: ALL_SUBJECTS.slice(0, 8), classes: ALL_CLASSES.slice(0, 5), teachers: faculty }),
      });
      recordTiming('http_ai_analyze', r.ms);
      if (r.status !== 200 || !r.data?.success) fail('2B AIAnalyze', i, `status=${r.status}`);
    }
  });
  console.log(`  ✓ 600 concurrent school read/ICS/AI requests finished in ${Date.now() - tStart2B}ms`);

  // 2C. 100 Concurrent SSE Stream Open + Init + Broadcast + Clean Disconnect (verify zero socket leaks)
  console.log('2C. Running 100 SSE Stream Connections + Broadcast + Close...');
  const tStart2C = Date.now();
  await runPool(Array.from({ length: 100 }, (_, i) => i), 20, async (i) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const tok = i % 3 === 0 ? adminToken : (Object.values(teacherTokens)[i % Object.values(teacherTokens).length] || '');
      const headers: Record<string, string> = tok ? { Authorization: `Bearer ${tok}` } : {};
      const res = await fetch(`${BASE_URL}/api/sync/events`, { headers, signal: controller.signal });
      if (res.status !== 200 || !res.body) {
        fail('2C SSEConnect', i, `status=${res.status}`);
        return;
      }
      const reader = res.body.getReader();
      const chunk = await reader.read();
      const text = new TextDecoder().decode(chunk.value || new Uint8Array());
      if (!text.includes('event: init')) {
        fail('2C SSEInit', i, 'Did not receive initial SSE event: init');
      }
      await reader.cancel().catch(() => {});
    } catch (e: any) {
      if (e?.name !== 'AbortError') {
        fail('2C SSEError', i, e?.message || String(e));
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  });
  // Give server a moment to process close events and check sseClients == 0
  await new Promise(r => setTimeout(r, 250));
  const telAfterSse = await apiJson(`/api/developer/telemetry?password=${DEV_PASS}`);
  if (telAfterSse.data?.sseClients > 2) {
    fail('2C SSELeak', 0, `SSE client leak detected: sseClients=${telAfterSse.data?.sseClients}`);
  }
  console.log(`  ✓ 100 SSE connections tested in ${Date.now() - tStart2C}ms (active sseClients=${telAfterSse.data?.sseClients})`);

  // 2D. Security, Clash Guard, RBAC & Validation Fuzzing (250 requests)
  console.log('2D. Running 250 Security, RBAC, Clash-Rejection, Conflict & Error-Matrix Checks...');
  const tStart2D = Date.now();
  const firstTeacher = testTeachers[0];
  const firstTeacherToken = teacherTokens[firstTeacher.id];
  await runPool(Array.from({ length: 250 }, (_, i) => i), 20, async (i) => {
    const kind = i % 10;
    if (kind === 0) {
      // Teacher trying to publish timetable -> 403
      const r = await apiJson('/api/timetable/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
        body: JSON.stringify({ timetable: { JS1A: {} } }),
      });
      if (r.status !== 403) fail('2D TeacherPublishBlocked', i, `Expected 403, got ${r.status}`);
    } else if (kind === 1) {
      // Direct write to ota_timetable_v2 via /api/sync/update -> 400
      const r = await apiJson('/api/sync/update', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ key: 'ota_timetable_v2', data: { hacked: true } }),
      });
      if (r.status !== 400) fail('2D DirectTTBlocked', i, `Expected 400, got ${r.status}`);
    } else if (kind === 2) {
      // Teacher modifying ANOTHER teacher's profile -> 403
      const otherId = testTeachers[1].id;
      const r = await apiJson(`/api/teachers/${otherId}/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
        body: JSON.stringify({ bio: 'hacked' }),
      });
      if (r.status !== 403) fail('2D CrossTeacherProfile', i, `Expected 403, got ${r.status}`);
    } else if (kind === 3) {
      // Teacher trying to self-approve via /api/sync/update -> must strip isApproved/approvalStatus!
      const r = await apiJson('/api/sync/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
        body: JSON.stringify({ key: 'ota_teachers_v3', item_id: firstTeacher.id, data: { bio: `stress_${i}`, isApproved: true } }),
      });
      if (r.status !== 200) fail('2D TeacherSelfUpdate', i, `status=${r.status}`);
    } else if (kind === 4) {
      // Publish Interclash -> 400 TIMETABLE_CLASH_DETECTED
      const r = await apiJson('/api/timetable/publish', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          timetable: {
            JS1A: { 0: { 0: { subjectId: 'math_jss', teacherId: 'x1', teacherIds: ['x1'] } } },
            JS1B: { 0: { 0: { subjectId: 'math_jss', teacherId: 'x1', teacherIds: ['x1'] } } },
          },
          baseRevisionId: currentRevisionId,
          force: true,
        }),
      });
      if (r.status !== 400 || r.data?.code !== 'TIMETABLE_CLASH_DETECTED') {
        fail('2D InterclashPublishReject', i, `Expected 400 clash, got ${r.status}`);
      }
    } else if (kind === 5) {
      // Publish Extraclash -> 400 TIMETABLE_CLASH_DETECTED
      const r = await apiJson('/api/timetable/publish', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          timetable: {
            SS1A1: { 0: { 0: { subjectId: 'phy_sci', teacherId: 'x1', teacherIds: ['x1', 'x2'] } } },
          },
          baseRevisionId: currentRevisionId,
          force: true,
        }),
      });
      if (r.status !== 400 || r.data?.code !== 'TIMETABLE_CLASH_DETECTED') {
        fail('2D ExtraclashPublishReject', i, `Expected 400 extraclash, got ${r.status}`);
      }
    } else if (kind === 6) {
      // Stale publish revision -> 409 Conflict
      const r = await apiJson('/api/timetable/publish', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          timetable: cleanFullGrid,
          baseRevisionId: 0,
        }),
      });
      // Note: isBaseline only triggers when currentRev <= 1, and we check currentRev >= 2 or force stale test below
      if (currentRevisionId > 1 && r.status !== 409) {
        fail('2D StalePublish409', i, `Expected 409 for stale rev 0 vs ${currentRevisionId}, got ${r.status}`);
      }
    } else if (kind === 7) {
      // Anonymous admin reset blocked
      const r = await apiJson('/api/sync/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (r.status !== 401 && r.status !== 403) fail('2D AnonResetBlocked', i, `got ${r.status}`);
    } else if (kind === 8) {
      // Delete default school blocked
      const r = await apiJson('/api/schools/ota_total_academy', {
        method: 'DELETE',
        headers: adminHeaders,
        body: JSON.stringify({}),
      });
      if (r.status !== 400) fail('2D DeleteDefaultSchoolBlocked', i, `Expected 400, got ${r.status}`);
    } else {
      // Password mismatch & role mismatch check (use unique usernames per i so rate limiter doesn't false-429 unrelated checks)
      const r = await apiJson('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `nonexistent_user_${i}`, password: 'wrong', role: 'TEACHER' }),
      });
      if (r.status !== 404 || r.data?.code !== 'USERNAME_NOT_FOUND') {
        fail('2D UserNotFound', i, `Expected 404 USERNAME_NOT_FOUND, got ${r.status}`);
      }
    }
  });
  console.log(`  ✓ 250 security & validation fuzz checks finished in ${Date.now() - tStart2D}ms`);

  // 2E. Realistic End-to-End School Lifecycle Mutations (100+ real Firestore-backed operations)
  console.log('2E. Running Realistic School Mutations (Schools, Lesson Notes, Requests, Chat, Absences, Exams, Recovery, Auto-Bind Concurrency)...');
  const tStart2E = Date.now();

  // 1) Concurrent teacher profile updates triggering autoBindTeacherToActiveTimetables
  await runPool(faculty.slice(5, 13), 4, async (t, i) => {
    const r = await apiJson(`/api/teachers/${t.id}/profile`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ bio: `Updated concurrently ${i}`, assignedClasses: t.assignedClasses, subjectsTaught: t.subjectsTaught }),
    });
    recordTiming('http_autobind_profile_concurrent', r.ms);
    if (r.status !== 200 || !r.data?.success) fail('2E ConcurrentProfileAutoBind', i, `status=${r.status}`);
  });

  // 2) Verify published timetable still has ZERO clashes after concurrent auto-binds!
  const pubAfterBind = await apiJson('/api/public/timetable');
  const bindClashes = findTimetableClashes(pubAfterBind.data?.timetable, ALL_CLASSES, faculty, ALL_SUBJECTS);
  if (bindClashes.hasClashes) {
    fail('2E PostConcurrentBindClash', 0, `Concurrent auto-bind created clashes: ${bindClashes.summaryMessages[0]}`);
  }

  // 3) Lesson notes updates (20 updates across slots)
  await runPool(Array.from({ length: 20 }, (_, i) => i), 5, async (i) => {
    const cls = ALL_CLASSES[i % 10].id;
    const d = i % 4;
    const p = i % 6;
    const r = await apiJson('/api/timetable/lesson-note', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ classId: cls, day: d, period: p, note: `Stress Lesson Note #${i}`, link: `https://example.edu/note/${i}` }),
    });
    recordTiming('http_lesson_note', r.ms);
    if (r.status !== 200 || !r.data?.success) fail('2E LessonNote', i, `status=${r.status}`);
  });

  // 4) Multi-School Create + Duplicate Rejection + Delete (5 schools)
  for (let i = 0; i < 5; i++) {
    const code = `STR${i}`;
    const createRes = await apiJson('/api/schools', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        name: `<b>Stress Academy ${i}</b>`,
        code,
        motto: 'Testing Integrity',
        address: 'Campus Rd',
        themeColor: '#2563eb',
      }),
    });
    recordTiming('http_school_create', createRes.ms);
    if (createRes.status !== 200 || !createRes.data?.school?.id) {
      fail('2E SchoolCreate', i, `status=${createRes.status} ${JSON.stringify(createRes.data)}`);
      continue;
    }
    const createdId = createRes.data.school.id;
    if (createRes.data.school.name.includes('<b>')) {
      fail('2E SchoolXSSStrip', i, 'HTML tags were not stripped from school name');
    }
    const dupRes = await apiJson('/api/schools', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: `Stress Academy ${i}`, code }),
    });
    if (dupRes.status !== 409) fail('2E SchoolDup409', i, `Expected 409, got ${dupRes.status}`);

    const delRes = await apiJson(`/api/schools/${createdId}`, {
      method: 'DELETE',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    if (delRes.status !== 200) fail('2E SchoolDelete', i, `status=${delRes.status}`);
  }

  // 5) Swaps/Requests, Chat, Absences, Exams, Notifications CRUD via /api/sync/update (30 operations)
  for (let i = 0; i < 10; i++) {
    const reqRes = await apiJson('/api/sync/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
      body: JSON.stringify({
        key: 'ota_requests_v2',
        item_id: `req_stress_${i}`,
        data: { id: `req_stress_${i}`, teacherId: firstTeacher.id, teacherName: firstTeacher.name, type: 'SWAP', details: `Stress swap ${i}`, status: 'PENDING', timestamp: Date.now() },
      }),
    });
    if (reqRes.status !== 200) fail('2E SwapReqCreate', i, `status=${reqRes.status}`);

    const chatRes = await apiJson('/api/sync/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
      body: JSON.stringify({
        key: 'ota_chat_messages',
        item_id: `chat_stress_${i}`,
        data: { id: `chat_stress_${i}`, senderId: firstTeacher.id, senderName: firstTeacher.name, content: `Stress chat ${i}`, timestamp: Date.now(), isFlagged: false },
      }),
    });
    if (chatRes.status !== 200) fail('2E ChatCreate', i, `status=${chatRes.status}`);

    const absRes = await apiJson('/api/sync/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${firstTeacherToken}` },
      body: JSON.stringify({
        key: 'ota_absences_v1',
        item_id: `abs_stress_${i}`,
        data: { id: `abs_stress_${i}`, teacherId: firstTeacher.id, date: '2026-12-10', reason: 'Workshop', status: 'REPORTED', timestamp: Date.now() },
      }),
    });
    if (absRes.status !== 200) fail('2E AbsenceCreate', i, `status=${absRes.status}`);
  }

  // 5b) Exams CRUD & Teacher Approve/Reject toggle + Change Password
  const examRes = await apiJson('/api/sync/update', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      key: 'ota_exams',
      item_id: 'exam_stress_1',
      data: { id: 'exam_stress_1', subjectId: 'math_jss', classId: 'JS1A', date: '2026-12-14', startTime: '09:00', endTime: '11:00', roomId: 'rm3', supervisorTeacherId: faculty[1].id },
    }),
  });
  if (examRes.status !== 200) fail('2E ExamCreate', 0, `status=${examRes.status}`);

  const secondTeacher = testTeachers[1];
  const rejRes = await apiJson('/api/teachers/approve', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ teacherId: secondTeacher.id, action: 'REJECT', reason: 'Stress toggle' }),
  });
  if (rejRes.status !== 200 || rejRes.data?.teacher?.approvalStatus !== 'REJECTED') {
    fail('2E TeacherReject', 0, `status=${rejRes.status}`);
  } else {
    const appRes = await apiJson('/api/teachers/approve', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ teacherId: secondTeacher.id, action: 'APPROVE' }),
    });
    if (appRes.status !== 200 || !appRes.data?.teacher?.isApproved) {
      fail('2E TeacherApprove', 0, `status=${appRes.status}`);
    }
  }

  // 6) Teacher password change + recovery flow
  const secondToken = teacherTokens[secondTeacher.id];
  const chgRes = await apiJson('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secondToken}` },
    body: JSON.stringify({ oldPassword: '  FacultyPass2026!  ', newPassword: 'ChangedPass2026!', role: 'TEACHER' }),
  });
  if (chgRes.status !== 200 || !chgRes.data?.success) {
    fail('2E ChangePassword', 0, `status=${chgRes.status} ${JSON.stringify(chgRes.data)}`);
  } else {
    const loginChg = await apiJson('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: secondTeacher.username, password: 'ChangedPass2026!', role: 'TEACHER' }),
    });
    if (loginChg.status !== 200 || !loginChg.data?.token) {
      fail('2E LoginAfterChangePass', 0, `status=${loginChg.status}`);
    }
  }

  const recoverRes = await apiJson('/api/auth/recover-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: firstTeacher.username, recoveryCode: 'RC0TEST' }),
  });
  if (recoverRes.status !== 200 || recoverRes.data?.teacherId !== firstTeacher.id) {
    fail('2E RecoverVerify', 0, `status=${recoverRes.status} ${JSON.stringify(recoverRes.data)}`);
  } else {
    const resetRes = await apiJson('/api/auth/reset-password-recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teacherId: firstTeacher.id, recoveryCode: 'RC0TEST', newPassword: 'NewStressPassword99!' }),
    });
    if (resetRes.status !== 200) {
      fail('2E RecoverReset', 0, `status=${resetRes.status} ${JSON.stringify(resetRes.data)}`);
    } else {
      const loginNew = await apiJson('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: firstTeacher.username, password: 'NewStressPassword99!', role: 'TEACHER' }),
      });
      if (loginNew.status !== 200 || !loginNew.data?.token) {
        fail('2E LoginAfterRecover', 0, `status=${loginNew.status}`);
      }
    }
  }

  const badIcsRes = await fetch(`${BASE_URL}/api/calendar/${firstTeacher.id}/wrong_invalid_token.ics`);
  if (badIcsRes.status !== 404) {
    fail('2E CalendarTokenStrict', 0, `Expected 404 for wrong ICS token, got ${badIcsRes.status}`);
  }

  // 7) Rapid sequential & concurrent publishes (revision monotonic check + 409 stale rejection)
  for (let i = 0; i < 5; i++) {
    const nextPub = await apiJson('/api/timetable/publish', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        timetable: cleanFullGrid,
        baseRevisionId: currentRevisionId,
        publisher: `Stress Admin Round ${i}`,
      }),
    });
    recordTiming('http_publish_seq', nextPub.ms);
    if (nextPub.status !== 200 || nextPub.data?.revisionId !== currentRevisionId + 1) {
      fail('2E MonotonicPublish', i, `expected rev ${currentRevisionId + 1}, got status=${nextPub.status} rev=${nextPub.data?.revisionId}`);
    } else {
      currentRevisionId = nextPub.data.revisionId;
    }
  }

  // Verify stale publish now returns 409
  const staleCheck = await apiJson('/api/timetable/publish', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ timetable: cleanFullGrid, baseRevisionId: currentRevisionId - 1 }),
  });
  if (staleCheck.status !== 409) {
    fail('2E StalePublish409', 0, `Expected 409 for stale rev, got ${staleCheck.status}`);
  }

  // Simultaneous publish race: 2 admins submit with identical baseRevisionId -> exactly 1 wins (200), 1 gets 409!
  const [raceA, raceB] = await Promise.all([
    apiJson('/api/timetable/publish', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ timetable: cleanFullGrid, baseRevisionId: currentRevisionId, publisher: 'Admin A' }),
    }),
    apiJson('/api/timetable/publish', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ timetable: cleanFullGrid, baseRevisionId: currentRevisionId, publisher: 'Admin B' }),
    }),
  ]);
  const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
  if (raceStatuses[0] !== 200 || raceStatuses[1] !== 409) {
    fail('2E ConcurrentPublishRace', 0, `Expected [200, 409], got [${raceStatuses.join(', ')}]`);
  } else {
    currentRevisionId = raceA.status === 200 ? raceA.data.revisionId : raceB.data.revisionId;
  }

  // 8) Integrity scan & Teacher Deletion scrub
  const scanRes = await apiJson('/api/developer/scan-integrity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: DEV_PASS }),
  });
  if (scanRes.status !== 200) {
    fail('2E ScanIntegrity', 0, `status=${scanRes.status}`);
  } else {
    console.log(`  ✓ Integrity scan: ${JSON.stringify(scanRes.data).slice(0, 220)}`);
  }

  const delTeachRes = await apiJson(`/api/teachers/${firstTeacher.id}`, {
    method: 'DELETE',
    headers: adminHeaders,
  });
  if (delTeachRes.status !== 200) {
    fail('2E TeacherDelete', 0, `status=${delTeachRes.status}`);
  }

  console.log(`  ✓ Realistic E2E school mutations finished in ${Date.now() - tStart2E}ms`);

  // 2F. Clean Baseline Reset so school handover remains pristine
  console.log('2F. Restoring clean school-ready baseline...');
  const resetBaseline = await apiJson('/api/developer/prepare-school-ready', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: DEV_PASS, clearTeachers: true }),
  });
  if (resetBaseline.status !== 200 || resetBaseline.data?.revisionId !== 0 || resetBaseline.data?.teachersRemaining !== 0) {
    fail('2F ResetBaseline', 0, `status=${resetBaseline.status} ${JSON.stringify(resetBaseline.data)}`);
  } else {
    console.log(`  ✓ Clean baseline restored: ${resetBaseline.data.message}`);
  }
}

function printLatencyReport() {
  console.log('\n=======================================================');
  console.log('PERFORMANCE & LATENCY PERCENTILES (ms)');
  console.log('=======================================================');
  for (const [k, arr] of Object.entries(timings).sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...arr].sort((a, b) => a - b);
    const avg = (sorted.reduce((s, v) => s + v, 0) / sorted.length).toFixed(1);
    const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;
    console.log(`  ${k.padEnd(34)} n=${String(sorted.length).padStart(4)} | avg=${avg.padStart(6)} | p50=${String(p50).padStart(4)} | p95=${String(p95).padStart(4)} | max=${String(max).padStart(5)}`);
  }
}

async function main() {
  const totalStart = Date.now();
  const phaseArg = process.argv.find(a => a.startsWith('--phase='))?.split('=')[1];

  let cleanGrid: TimetableGrid;
  if (phaseArg === '2') {
    const faculty = buildRealisticFaculty(1);
    const gen = await generateTimetable(faculty, ALL_CLASSES, ALL_SUBJECTS, 'BALANCED', () => {}, { goal: 'BALANCED', forceSinglePeriods: true });
    cleanGrid = gen.timetable;
    await runPhase2LiveServerStress(cleanGrid);
  } else if (phaseArg === '1') {
    await runPhase1EngineStress();
  } else {
    cleanGrid = await runPhase1EngineStress();
    await runPhase2LiveServerStress(cleanGrid);
  }
  printLatencyReport();

  console.log('\n=======================================================');
  console.log(`EXTREME STRESS TEST COMPLETE in ${((Date.now() - totalStart) / 1000).toFixed(1)}s`);
  console.log(`TOTAL FAILURES: ${failures.length}`);
  console.log('=======================================================');

  if (failures.length > 0) {
    console.error('First 25 failures:', failures.slice(0, 25));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('STRESS TEST CRASHED:', err);
  process.exit(1);
});
