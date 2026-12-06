import {
    Teacher,
    Class,
    Subject,
    TimetableGrid,
    TimetableCell,
    GeneratorConfig,
    Availability,
    ReasoningReport,
    ClassAllocationSummary
} from '../types';
import { PARALLEL_SUBJECTS, DAYS, TIMETABLE_CONFIG } from '../constants';
import { getEligibleSubjectsForClass, resolveMaxPerDay, isTeacherQualifiedForSubject } from './curriculum_eligibility';
import { extractUniqueCellTeacherIds } from './clashDetection';

const MAX_PERIODS = TIMETABLE_CONFIG.PERIODS_PER_DAY;
const DAYS_COUNT = TIMETABLE_CONFIG.DAYS_COUNT;

function shuffleInPlace<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
    return arr;
}

function getTimeBand(p: number): 0 | 1 | 2 {
    // 0: Morning (P1-P3), 1: Midday (P4-P5), 2: Afternoon (P6-P8)
    if (p <= 2) return 0;
    if (p <= 4) return 1;
    return 2;
}

interface RandomTask {
    id: string;
    classId: string;
    subjectId: string;
    subjectName: string;
    teacherIds: string[];
    candidateTeacherSets: string[][];
    isParallel: boolean;
    duration: 1 | 2;
    priority: number;
    teacherLoad: number;
    constraintScore: number;
    isCore: boolean;
}

interface RandomSlotCandidate {
    d: number;
    p: number;
    teacherIds: string[];
    score: number;
}

interface RandomSolverState {
    grid: TimetableGrid;
    teacherSchedule: string[][][];
    teacherDailyLoad: number[][];
    teacherWeeklyLoad: number[];
    classDailySubjects: Set<string>[][];
    classDailyLoad: number[][];
    classDailyCoreCount: number[][];
}

/**
 * Second Scheduling Brain: EvenRandomSolver
 *
 * Completely isolated from ConstraintSolver (Brain 1).
 * Distributes ALL subjects (core & non-core alike) evenly and randomly across
 * Morning (P1-P3), Midday (P4-P5), Afternoon (P6-P8), and Monday-Friday weekdays
 * while strictly enforcing zero Interclash, zero Extraclash, Friday P7-P8 Worship,
 * curriculum frequencies, teacher availability, and daily caps.
 */
export class EvenRandomSolver {
    private teachers: Teacher[];
    private classes: Class[];
    private subjects: Subject[];
    private config: GeneratorConfig;
    private tasks: RandomTask[] = [];
    private state: RandomSolverState;
    private teacherToIndex: Map<string, number>;
    private classToIndex: Map<string, number>;
    private subjectMap: Map<string, Subject>;
    private teacherMap: Map<string, Teacher>;
    private classMap: Map<string, Class>;
    private iterations = 0;
    private classSolveIterations = 0;
    private startTime = 0;
    private timeLimit = 25000;

    private onProgress?: (progress: number, message: string) => void;
    private onSync?: (grid: TimetableGrid) => void;
    private lastYieldTime = 0;
    private lastSyncTime = 0;

    private aborted = false;
    private totalRequiredSlots = 0;
    private totalCurriculumRequiredSlots = 0;
    private bottleneckList: Set<string> = new Set();

    constructor(
        teachers: Teacher[],
        classes: Class[],
        subjects: Subject[],
        config: GeneratorConfig,
        existingGrid?: TimetableGrid,
        onProgress?: (progress: number, message: string) => void,
        onSync?: (grid: TimetableGrid) => void
    ) {
        this.teachers = teachers;
        this.classes = classes;
        this.subjects = subjects;
        this.config = config;
        this.onProgress = onProgress;
        this.onSync = onSync;

        this.teacherToIndex = new Map(teachers.map((t, i) => [t.id, i]));
        this.classToIndex = new Map(classes.map((c, i) => [c.id, i]));
        this.subjectMap = new Map(subjects.map(s => [s.id, s]));
        this.teacherMap = new Map(teachers.map(t => [t.id, t]));
        this.classMap = new Map(classes.map(c => [c.id, c]));

        this.state = {
            grid: {},
            teacherSchedule: Array.from({ length: teachers.length }, () =>
                Array.from({ length: DAYS_COUNT }, () => new Array(MAX_PERIODS).fill(''))
            ),
            teacherDailyLoad: Array.from({ length: teachers.length }, () => new Array(DAYS_COUNT).fill(0)),
            teacherWeeklyLoad: new Array(teachers.length).fill(0),
            classDailySubjects: Array.from({ length: classes.length }, () =>
                Array.from({ length: DAYS_COUNT }, () => new Set<string>())
            ),
            classDailyLoad: Array.from({ length: classes.length }, () => new Array(DAYS_COUNT).fill(0)),
            classDailyCoreCount: Array.from({ length: classes.length }, () => new Array(DAYS_COUNT).fill(0))
        };

        classes.forEach(c => {
            this.state.grid[c.id] = {};
            for (let d = 0; d < DAYS_COUNT; d++) {
                this.state.grid[c.id][d] = {};
                for (let p = 0; p < MAX_PERIODS; p++) {
                    if (d === 4 && p >= MAX_PERIODS - 2) {
                        this.state.grid[c.id][d][p] = {
                            subjectId: 'WORSHIP',
                            teacherId: 'SYSTEM',
                            teacherIds: ['SYSTEM'],
                            isManual: true,
                            isDouble: false,
                            classId: c.id
                        };
                    } else {
                        this.state.grid[c.id][d][p] = null;
                    }
                }
            }
        });

        this.prepareTasks(existingGrid);
        this.checkTeacherCapacity();
    }

    private isLayoutOnlyMode(): boolean {
        return !!this.config.classLayoutOnly || this.teachers.length === 0;
    }

    private getTeacherMaxWeeklyCap(teacher?: Teacher): number {
        const raw = teacher?.maxPeriodsPerWeek;
        if (typeof raw === 'number' && raw > 0) return Math.min(raw, 38);
        const globalCap = this.config.maxWeeklyPeriodsPerTeacher;
        if (typeof globalCap === 'number' && globalCap > 0) return Math.min(globalCap, 38);
        return 38;
    }

    private isMandatedFreeSlot(day: number, period: number): boolean {
        return day === 4 && period >= MAX_PERIODS - 2;
    }

    private extractCellTeacherIds(cell?: TimetableCell | null): string[] {
        return extractUniqueCellTeacherIds(cell);
    }

    private checkTeacherCapacity() {
        const teacherTotalLoad: Record<string, number> = {};
        this.tasks.forEach(t => {
            if (t.candidateTeacherSets.length !== 1) return;
            t.candidateTeacherSets[0].forEach(tid => {
                if (tid === 'SYSTEM') return;
                teacherTotalLoad[tid] = (teacherTotalLoad[tid] || 0) + t.duration;
            });
        });

        for (const tid in teacherTotalLoad) {
            const load = teacherTotalLoad[tid];
            const teacher = this.teacherMap.get(tid);
            const cap = this.getTeacherMaxWeeklyCap(teacher);
            if (load > cap) {
                const msg = `Teacher ${teacher?.name || tid} is assigned ${load} periods/week (max physical capacity is 38).`;
                this.bottleneckList.add(msg);
                this.onProgress?.(0, `Warning: ${msg}`);
            }
        }
    }

    private countTeacherAvailableSlots(teacher: Teacher): number {
        let count = 0;
        for (let d = 0; d < DAYS_COUNT; d++) {
            for (let p = 0; p < MAX_PERIODS; p++) {
                if (this.isMandatedFreeSlot(d, p)) continue;
                if (teacher.availability?.[d]?.[p] === Availability.UNAVAILABLE) continue;
                count++;
            }
        }
        return count;
    }

    private prepareTasks(existingGrid?: TimetableGrid) {
        this.totalRequiredSlots = 0;
        this.totalCurriculumRequiredSlots = 0;

        const manualSubjectCounts: Record<string, Record<string, number>> = {};

        if (existingGrid && this.config.preserveManualEdits) {
            for (const cId in existingGrid) {
                if (!this.state.grid[cId]) continue;
                if (!manualSubjectCounts[cId]) manualSubjectCounts[cId] = {};

                for (let d = 0; d < DAYS_COUNT; d++) {
                    for (let p = 0; p < MAX_PERIODS; p++) {
                        const cell = existingGrid[cId]?.[d]?.[p];
                        if (cell && cell.isManual && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') {
                            this.applyManualLock(cId, d, p, cell);
                            manualSubjectCounts[cId][cell.subjectId] = (manualSubjectCounts[cId][cell.subjectId] || 0) + 1;
                        }
                    }
                }
            }
        }

        const projectedTeacherCounts = new Map<string, number>();
        for (let i = 0; i < this.teachers.length; i++) {
            if (this.state.teacherWeeklyLoad[i] > 0) {
                projectedTeacherCounts.set(this.teachers[i].id, this.state.teacherWeeklyLoad[i]);
            }
        }

        const resolveTeacherOptions = (
            classObj: Class,
            sub: Subject,
            countNeeded: number
        ): { primary: string[]; candidates: string[][]; isParallel: boolean } => {
            const isParallel = PARALLEL_SUBJECTS.includes(sub.id);
            if (this.isLayoutOnlyMode()) {
                return { primary: [], candidates: [], isParallel };
            }

            if (sub.preferredTeacherId) {
                const pref = this.teacherMap.get(sub.preferredTeacherId);
                if (pref && isTeacherQualifiedForSubject(pref, sub)) {
                    const primary = [pref.id];
                    const candidates: string[][] = [primary];
                    const others = this.teachers
                        .filter(t => t.id !== pref.id && isTeacherQualifiedForSubject(t, sub))
                        .sort((a, b) => (projectedTeacherCounts.get(a.id) || 0) - (projectedTeacherCounts.get(b.id) || 0));
                    for (const ot of others) candidates.push([ot.id]);
                    projectedTeacherCounts.set(pref.id, (projectedTeacherCounts.get(pref.id) || 0) + countNeeded);
                    return { primary, candidates, isParallel };
                }
            }

            if (sub.assignedTeacherIds && sub.assignedTeacherIds.length > 0) {
                const validTids = sub.assignedTeacherIds.filter(id => {
                    const t = this.teacherMap.get(id);
                    return t && isTeacherQualifiedForSubject(t, sub);
                });
                if (validTids.length > 0) {
                    const sortedAssigned = [...validTids].sort(
                        (a, b) => (projectedTeacherCounts.get(a) || 0) - (projectedTeacherCounts.get(b) || 0)
                    );
                    const primary = [sortedAssigned[0]];
                    projectedTeacherCounts.set(primary[0], (projectedTeacherCounts.get(primary[0]) || 0) + countNeeded);
                    return { primary, candidates: sortedAssigned.map(id => [id]), isParallel };
                }
            }

            const classAssigned = this.teachers.filter(
                t => isTeacherQualifiedForSubject(t, sub) && t.assignedClasses.includes(classObj.id)
            );
            const allQualified = this.teachers.filter(t => isTeacherQualifiedForSubject(t, sub));

            if (allQualified.length === 0) {
                this.bottleneckList.add(`Teacher Capacity Shortage: No qualified teacher available to teach ${sub.name} in ${classObj.name}.`);
                return { primary: [], candidates: [], isParallel };
            }

            if (isParallel) {
                const pool = classAssigned.length > 0 ? classAssigned : allQualified;
                const poolIds = new Set(pool.map(t => t.id));
                const combinedPool = [...pool, ...allQualified.filter(t => !poolIds.has(t.id))];
                const sortedPool = combinedPool.sort((a, b) => {
                    const inPoolA = poolIds.has(a.id) ? 0 : 1;
                    const inPoolB = poolIds.has(b.id) ? 0 : 1;
                    if (inPoolA !== inPoolB) return inPoolA - inPoolB;
                    return (projectedTeacherCounts.get(a.id) || 0) - (projectedTeacherCounts.get(b.id) || 0);
                });
                const underloaded = sortedPool.filter(t => ((projectedTeacherCounts.get(t.id) || 0) + countNeeded) <= this.getTeacherMaxWeeklyCap(t));
                const ordered = underloaded.length > 0
                    ? [...underloaded, ...sortedPool.filter(t => !underloaded.includes(t))]
                    : sortedPool;
                const candidates = ordered.map(t => [t.id]);
                const primary = candidates[0] || [];
                if (primary.length > 0) {
                    projectedTeacherCounts.set(primary[0], (projectedTeacherCounts.get(primary[0]) || 0) + countNeeded);
                }
                return { primary, candidates, isParallel };
            }

            const classIds = new Set(classAssigned.map(t => t.id));
            const ranked = [...allQualified].sort((a, b) => {
                const loadA = projectedTeacherCounts.get(a.id) || 0;
                const loadB = projectedTeacherCounts.get(b.id) || 0;
                const inClassA = classIds.has(a.id) ? 0 : 1;
                const inClassB = classIds.has(b.id) ? 0 : 1;
                const softCapA = loadA + countNeeded <= 28 ? 0 : (loadA + countNeeded <= 38 ? 1 : 2);
                const softCapB = loadB + countNeeded <= 28 ? 0 : (loadB + countNeeded <= 38 ? 1 : 2);
                if (softCapA !== softCapB) return softCapA - softCapB;
                if (inClassA !== inClassB && loadA <= 28 && loadB <= 28) return inClassA - inClassB;
                return loadA - loadB;
            });

            const candidates = ranked.map(t => [t.id]);
            const primary = candidates[0] || [];
            if (primary.length > 0) {
                projectedTeacherCounts.set(primary[0], (projectedTeacherCounts.get(primary[0]) || 0) + countNeeded);
            }
            return { primary, candidates, isParallel };
        };

        const eligibleTeachingSlotsPerClass = TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;

        for (const classObj of this.classes) {
            const classSubjects = shuffleInPlace([...getEligibleSubjectsForClass(classObj, this.subjects)]);
            let classCurriculumTotal = 0;

            for (const sub of classSubjects) {
                const manualCount = manualSubjectCounts[classObj.id]?.[sub.id] || 0;
                const requestedCount = sub.defaultPeriodCount || sub.periodsPerWeek || 3;
                classCurriculumTotal += requestedCount;
                this.totalCurriculumRequiredSlots += requestedCount;
                this.totalRequiredSlots += requestedCount;

                const countNeeded = Math.max(0, requestedCount - manualCount);
                if (countNeeded <= 0) continue;

                const teacherOpt = resolveTeacherOptions(classObj, sub, countNeeded);
                const teacherLoad = teacherOpt.primary.reduce((acc, tid) => acc + (projectedTeacherCounts.get(tid) || 0), 0);

                let minAvail = 38;
                for (const tid of teacherOpt.primary) {
                    const tObj = this.teacherMap.get(tid);
                    if (tObj) {
                        minAvail = Math.min(minAvail, this.countTeacherAvailableSlots(tObj));
                    }
                }
                const scarcityBonus = teacherOpt.candidates.length <= 1 ? 50 : Math.max(0, 30 - teacherOpt.candidates.length * 8);
                const availBonus = Math.max(0, 38 - minAvail) * 2;
                const loadBonus = Math.min(40, teacherLoad);
                const constraintScore = scarcityBonus + availBonus + loadBonus;

                for (let i = 0; i < countNeeded; i++) {
                    this.tasks.push({
                        id: `${classObj.id}-${sub.id}-${i + 1}`,
                        classId: classObj.id,
                        subjectId: sub.id,
                        subjectName: sub.name,
                        teacherIds: teacherOpt.primary,
                        candidateTeacherSets: teacherOpt.candidates,
                        isParallel: teacherOpt.isParallel,
                        duration: 1,
                        priority: 3,
                        teacherLoad,
                        constraintScore,
                        isCore: sub.isCore
                    });
                }
            }

            if (classCurriculumTotal > eligibleTeachingSlotsPerClass) {
                const excess = classCurriculumTotal - eligibleTeachingSlotsPerClass;
                this.bottleneckList.add(`${classObj.name} has ${classCurriculumTotal} configured curriculum periods, exceeding the ${eligibleTeachingSlotsPerClass} available teaching slots (excess of ${excess} periods).`);
            }
        }

        // Interleave ALL subjects (Core & Non-Core mixed together randomly!) per class
        // rather than scheduling Core subjects first in early periods.
        const classTaskMap = new Map<string, RandomTask[]>();
        for (const task of this.tasks) {
            if (!classTaskMap.has(task.classId)) classTaskMap.set(task.classId, []);
            classTaskMap.get(task.classId)!.push(task);
        }

        const mixedTasks: RandomTask[] = [];
        for (const [, cTasks] of classTaskMap.entries()) {
            const subMap = new Map<string, RandomTask[]>();
            for (const t of cTasks) {
                if (!subMap.has(t.subjectId)) subMap.set(t.subjectId, []);
                subMap.get(t.subjectId)!.push(t);
            }

            // Mix tight-teacher subjects slightly early so backtracking remains fast,
            // while shuffling subject order each run for true randomized layouts.
            const entries = Array.from(subMap.entries());
            shuffleInPlace(entries);
            entries.sort((a, b) => {
                const tightA = a[1][0]?.candidateTeacherSets.length <= 1 ? 1 : 0;
                const tightB = b[1][0]?.candidateTeacherSets.length <= 1 ? 1 : 0;
                if (tightA !== tightB && !this.isLayoutOnlyMode()) return tightB - tightA;
                return 0;
            });

            let round = 0;
            let hasMore = true;
            while (hasMore) {
                hasMore = false;
                const roundItems: RandomTask[] = [];
                for (let i = 0; i < entries.length; i++) {
                    const subTasks = entries[i][1];
                    if (round < subTasks.length) {
                        roundItems.push(subTasks[round]);
                        hasMore = true;
                    }
                }
                shuffleInPlace(roundItems);
                mixedTasks.push(...roundItems);
                round++;
            }
        }

        this.tasks = mixedTasks;
    }

    private applyManualLock(classId: string, d: number, p: number, cell: TimetableCell) {
        if (this.isMandatedFreeSlot(d, p)) return;
        const cIdx = this.classToIndex.get(classId);
        if (cIdx === undefined) return;

        const rawTids = this.extractCellTeacherIds(cell);
        if (rawTids.length > 1) {
            this.bottleneckList.add(`Manual Lock Extraclash Sanitized: Reduced ${rawTids.length} co-teachers to 1 in ${classId} on ${DAYS[d]} P${p + 1}.`);
        }

        let chosenTid = '';
        for (const tid of rawTids) {
            const tIdx = this.teacherToIndex.get(tid);
            if (tIdx === undefined) {
                chosenTid = tid;
                break;
            }
            const tObj = this.teacherMap.get(tid);
            const tName = tObj?.name || tid;
            if (tObj?.availability?.[d]?.[p] === Availability.UNAVAILABLE) {
                this.bottleneckList.add(`Manual Lock Availability Conflict Prevented: Teacher ${tName} is UNAVAILABLE in ${classId} on ${DAYS[d]} P${p + 1}; cleared unavailable assignment.`);
                continue;
            }
            const existingClassId = this.state.teacherSchedule[tIdx][d][p];
            if (!existingClassId || existingClassId === classId) {
                chosenTid = tid;
                break;
            } else {
                this.bottleneckList.add(`Manual Lock Interclash Prevented: Teacher ${tName} is already locked in ${existingClassId} on ${DAYS[d]} P${p + 1}; cleared duplicate assignment from ${classId}.`);
            }
        }

        const sanitizedCell: TimetableCell = {
            ...cell,
            teacherId: chosenTid,
            teacherIds: chosenTid ? [chosenTid] : [],
            classId
        };

        this.state.grid[classId][d][p] = sanitizedCell;

        if (chosenTid) {
            const tIdx = this.teacherToIndex.get(chosenTid);
            if (tIdx !== undefined) {
                this.state.teacherSchedule[tIdx][d][p] = classId;
                this.state.teacherDailyLoad[tIdx][d]++;
                this.state.teacherWeeklyLoad[tIdx]++;
            }
        }

        this.state.classDailySubjects[cIdx][d].add(sanitizedCell.subjectId);
        this.state.classDailyLoad[cIdx][d]++;
        if (this.subjectMap.get(sanitizedCell.subjectId)?.isCore) {
            this.state.classDailyCoreCount[cIdx][d]++;
        }
    }

    private getOrderedClasses(classTaskMap: Map<string, RandomTask[]>): Class[] {
        const list = [...this.classes];
        shuffleInPlace(list);
        if (this.isLayoutOnlyMode()) return list;

        const scored = list.map(c => {
            const cIdx = this.classToIndex.get(c.id)!;
            const cTasks = classTaskMap.get(c.id) || [];
            let manualLocks = 0;
            for (let d = 0; d < DAYS_COUNT; d++) {
                manualLocks += this.state.classDailyLoad[cIdx]?.[d] || 0;
            }
            const constraintSum = cTasks.reduce((acc, t) => acc + t.constraintScore, 0);
            const randomFactor = Math.random() * 40;
            return {
                classObj: c,
                difficulty: cTasks.length * 10 + manualLocks * 25 + constraintSum / Math.max(1, cTasks.length) + randomFactor
            };
        });

        scored.sort((a, b) => b.difficulty - a.difficulty);
        return scored.map(m => m.classObj);
    }

    public async solve(): Promise<{ success: boolean; grid: TimetableGrid }> {
        this.startTime = Date.now();
        this.lastYieldTime = Date.now();
        this.iterations = 0;

        const classTaskMap = new Map<string, RandomTask[]>();
        for (const classObj of this.classes) {
            classTaskMap.set(classObj.id, []);
        }
        for (const task of this.tasks) {
            classTaskMap.get(task.classId)?.push(task);
        }

        const orderedClasses = this.getOrderedClasses(classTaskMap);

        for (const classObj of orderedClasses) {
            let classTasks = classTaskMap.get(classObj.id) || [];
            if (classTasks.length === 0) continue;

            if (classTasks.length > TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS) {
                classTasks = classTasks.slice(0, TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS);
            }

            this.classSolveIterations = 0;
            const classSuccess = await this.backtrackClass(classObj, classTasks, 0);
            if (!classSuccess) {
                this.fillUnplacedTasksForClass(classObj, classTasks);
            }
        }

        this.fillUnplacedTasks();
        this.repairUnassignedTeacherSlots();
        this.optimizeEvenDistribution();
        this.rebuildStateFromGrid();

        if (this.onSync) {
            this.onSync(JSON.parse(JSON.stringify(this.state.grid)));
        }

        const isComplete = this.isCompleteGrid();
        return { success: isComplete, grid: this.state.grid };
    }

    private isTeacherValidAtSlot(
        tid: string,
        d: number,
        p: number,
        duration: 1 | 2,
        ignoreClassId?: string,
        checkWeeklyCap = true
    ): boolean {
        if (tid === 'SYSTEM') return true;
        const tIdx = this.teacherToIndex.get(tid);
        const teacher = this.teacherMap.get(tid);
        if (tIdx === undefined || !teacher) return true;

        const occupied1 = this.state.teacherSchedule[tIdx][d][p];
        if (occupied1 && occupied1 !== ignoreClassId) return false;
        if (duration === 2) {
            const occupied2 = this.state.teacherSchedule[tIdx][d][p + 1];
            if (occupied2 && occupied2 !== ignoreClassId) return false;
        }

        if (teacher.availability?.[d]?.[p] === Availability.UNAVAILABLE) return false;
        if (duration === 2 && teacher.availability?.[d]?.[p + 1] === Availability.UNAVAILABLE) return false;

        if (checkWeeklyCap && this.state.teacherWeeklyLoad[tIdx] + duration > this.getTeacherMaxWeeklyCap(teacher)) return false;

        const maxConsecutive = this.config.maxConsecutiveTeacherPeriods || 4;
        let consecutive = duration;
        let back = p - 1;
        while (back >= 0) {
            const occ = this.state.teacherSchedule[tIdx][d][back];
            if (!occ || occ === ignoreClassId) break;
            consecutive++;
            back--;
        }
        let fwd = p + duration;
        while (fwd < MAX_PERIODS) {
            const occ = this.state.teacherSchedule[tIdx][d][fwd];
            if (!occ || occ === ignoreClassId) break;
            consecutive++;
            fwd++;
        }

        return consecutive <= maxConsecutive;
    }

    private computeTeacherIdleGapsOnDay(tIdx: number, d: number, hypotheticalAddP?: number): number {
        let firstP = -1;
        let lastP = -1;
        let taughtCount = 0;

        for (let p = 0; p < MAX_PERIODS; p++) {
            const active = Boolean(this.state.teacherSchedule[tIdx][d][p]) || p === hypotheticalAddP;
            if (active) {
                if (firstP === -1) firstP = p;
                lastP = p;
                taughtCount++;
            }
        }

        if (taughtCount <= 1 || firstP === -1 || lastP <= firstP) return 0;
        return Math.max(0, (lastP - firstP + 1) - taughtCount);
    }

    private pickBestTeacherSetForSlot(task: RandomTask, d: number, p: number): string[] | null {
        if (this.isLayoutOnlyMode() || task.candidateTeacherSets.length === 0) {
            return [];
        }

        const goal = this.config.goal || 'BALANCED';
        let bestSet: string[] | null = null;
        let bestTeacherScore = -Infinity;

        for (let idx = 0; idx < task.candidateTeacherSets.length; idx++) {
            const candidateSet = task.candidateTeacherSets[idx];
            if (candidateSet.length === 0) continue;

            let valid = true;
            let score = idx === 0 ? 12 : Math.max(0, 8 - idx * 2);

            for (const tid of candidateSet) {
                if (!this.isTeacherValidAtSlot(tid, d, p, task.duration)) {
                    valid = false;
                    break;
                }
                const tIdx = this.teacherToIndex.get(tid);
                const tObj = this.teacherMap.get(tid);
                if (tIdx !== undefined && tObj) {
                    const dayLoad = this.state.teacherDailyLoad[tIdx][d];
                    const dailyWeight = goal === 'TEACHER_FRIENDLY' ? 22 : 14;
                    score -= dayLoad * dailyWeight;

                    const weekLoad = this.state.teacherWeeklyLoad[tIdx];
                    score -= weekLoad * 0.9;

                    const gapAfter = this.computeTeacherIdleGapsOnDay(tIdx, d, p);
                    score -= gapAfter * (goal === 'TEACHER_FRIENDLY' ? 16 : 8);

                    if (this.config.respectTeacherPreferences !== false) {
                        const avail = tObj.availability?.[d]?.[p];
                        if (avail === Availability.PREFER) score += (goal === 'TEACHER_FRIENDLY' ? 40 : 20);
                        if (avail === Availability.AVOID) score -= (goal === 'TEACHER_FRIENDLY' ? 40 : 20);
                    }
                }
            }

            // Mild random tie-breaker across equally suitable teachers
            score += Math.random() * 4;

            if (valid && score > bestTeacherScore) {
                bestTeacherScore = score;
                bestSet = candidateSet;
            }
        }

        return bestSet;
    }

    private computeDaySubjectCount(classId: string, d: number, subjectId: string): number {
        let count = 0;
        for (let p = 0; p < MAX_PERIODS; p++) {
            if (this.state.grid[classId]?.[d]?.[p]?.subjectId === subjectId) {
                count++;
            }
        }
        return count;
    }

    private computeSubjectBandCounts(classId: string, subjectId: string): [number, number, number] {
        const bands: [number, number, number] = [0, 0, 0];
        for (let d = 0; d < DAYS_COUNT; d++) {
            for (let p = 0; p < MAX_PERIODS; p++) {
                if (this.state.grid[classId]?.[d]?.[p]?.subjectId === subjectId) {
                    bands[getTimeBand(p)]++;
                }
            }
        }
        return bands;
    }

    private canPlaceInClass(task: RandomTask, classObj: Class, d: number, p: number, allowConsecutive = false): boolean {
        if (this.isMandatedFreeSlot(d, p)) return false;
        if (task.duration === 2 && this.isMandatedFreeSlot(d, p + 1)) return false;

        if (this.state.grid[classObj.id][d][p]) return false;
        if (task.duration === 2 && this.state.grid[classObj.id][d][p + 1]) return false;

        // Zero Morning-Only restriction here! All periods P1..P8 are open to ALL subjects.
        if (!allowConsecutive) {
            if (p > 0 && this.state.grid[classObj.id][d][p - 1]?.subjectId === task.subjectId) {
                return false;
            }
            if (p < MAX_PERIODS - 1 && this.state.grid[classObj.id][d][p + 1]?.subjectId === task.subjectId) {
                return false;
            }
        }

        return true;
    }

    private scoreSlotEvenRandom(
        d: number,
        p: number,
        task: RandomTask,
        pickedTeachers: string[],
        classObj: Class,
        cIdx: number
    ): number {
        const goal = this.config.goal || 'BALANCED';
        let score = 0;

        // 1. Even weekday load balance across days
        const dayLoad = this.state.classDailyLoad[cIdx][d];
        const friOffset = d === 4 ? 1.5 : 0; // Friday has 6 instructional slots instead of 8
        score -= (dayLoad + friOffset) * (goal === 'STUDENT_FRIENDLY' ? 24 : 18);

        // 2. Time-band balance per subject (spread across Morning P1-P3, Midday P4-P5, Afternoon P6-P8!)
        const bands = this.computeSubjectBandCounts(classObj.id, task.subjectId);
        const targetBand = getTimeBand(p);
        const minBandCount = Math.min(bands[0], bands[1], bands[2]);
        if (bands[targetBand] === minBandCount) {
            score += 95;
        } else {
            score -= (bands[targetBand] - minBandCount) * 85;
        }

        // 3. Same-subject same-period avoidance across weekdays
        let samePeriodCount = 0;
        for (let od = 0; od < DAYS_COUNT; od++) {
            if (od !== d && this.state.grid[classObj.id][od]?.[p]?.subjectId === task.subjectId) {
                samePeriodCount++;
            }
        }
        if (samePeriodCount > 0) {
            score -= samePeriodCount * 115;
        } else {
            score += 45;
        }

        // 4. Distinct weekday spreading (never double-up a subject on the same day while empty days remain)
        const existingDayCount = this.computeDaySubjectCount(classObj.id, d, task.subjectId);
        if (existingDayCount > 0) {
            score -= existingDayCount * 460;
        } else {
            score += 65;
        }

        // 5. Balanced core/non-core distribution across the day & time bands (no core-only mornings!)
        if (task.isCore) {
            const coreToday = this.state.classDailyCoreCount[cIdx][d];
            score -= coreToday * 16;

            // Count core subjects in the same band today so core subjects spread across morning/midday/afternoon
            let sameBandCoreToday = 0;
            for (let tp = 0; tp < MAX_PERIODS; tp++) {
                if (getTimeBand(tp) === targetBand) {
                    const existing = this.state.grid[classObj.id]?.[d]?.[tp];
                    if (existing && this.subjectMap.get(existing.subjectId)?.isCore) {
                        sameBandCoreToday++;
                    }
                }
            }
            score -= sameBandCoreToday * 20;
        }

        // 6. Teacher balance, gap minimization & availability preferences
        if (!this.isLayoutOnlyMode() && pickedTeachers.length > 0) {
            const teacherMult = goal === 'TEACHER_FRIENDLY' ? 2.0 : 1.0;
            for (const tid of pickedTeachers) {
                const teacher = this.teacherMap.get(tid);
                const tIdx = this.teacherToIndex.get(tid);
                if (this.config.respectTeacherPreferences !== false && teacher?.availability?.[d]) {
                    const avail = teacher.availability[d][p];
                    if (avail === Availability.PREFER) score += (goal === 'TEACHER_FRIENDLY' ? 55 : 22);
                    if (avail === Availability.AVOID) score -= (goal === 'TEACHER_FRIENDLY' ? 50 : 22);
                }
                if (tIdx !== undefined) {
                    score -= this.state.teacherDailyLoad[tIdx][d] * 14 * teacherMult;
                    score -= this.computeTeacherIdleGapsOnDay(tIdx, d, p) * 10 * teacherMult;
                }
            }
        }

        // 7. Avoid identical 2-subject consecutive runs across days
        if (p > 0) {
            const prevSub = this.state.grid[classObj.id][d]?.[p - 1]?.subjectId;
            if (prevSub && prevSub !== 'FREE' && prevSub !== 'WORSHIP') {
                for (let od = 0; od < DAYS_COUNT; od++) {
                    if (
                        od !== d &&
                        this.state.grid[classObj.id][od]?.[p - 1]?.subjectId === prevSub &&
                        this.state.grid[classObj.id][od]?.[p]?.subjectId === task.subjectId
                    ) {
                        score -= 45;
                    }
                }
            }
        }

        // 8. Avoid adjacent identical subjects on the same day
        if (p > 0 && this.state.grid[classObj.id][d][p - 1]?.subjectId === task.subjectId) score -= 120;
        if (p < MAX_PERIODS - 1 && this.state.grid[classObj.id][d][p + 1]?.subjectId === task.subjectId) score -= 120;

        // 9. Friday relaxation if opted in
        if (this.config.style?.fridayRelaxation && d === 4 && p >= 4) {
            score -= 15;
        }

        // 10. Strong random tie-breaking so every generation produces a genuinely randomized even spread
        score += Math.random() * 24;

        return score;
    }

    private findValidSlots(task: RandomTask, classObj: Class, cIdx: number, relaxConstraints = false): RandomSlotCandidate[] {
        const candidates: RandomSlotCandidate[] = [];
        const sub = this.subjectMap.get(task.subjectId);
        const maxDaily = sub ? resolveMaxPerDay(sub) : 2;

        const daysOrder = shuffleInPlace([0, 1, 2, 3, 4]);
        const periodsOrder = shuffleInPlace(Array.from({ length: task.duration === 2 ? MAX_PERIODS - 1 : MAX_PERIODS }, (_, i) => i));

        for (const d of daysOrder) {
            if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) >= maxDaily) continue;

            for (const p of periodsOrder) {
                if (!this.canPlaceInClass(task, classObj, d, p, relaxConstraints)) continue;

                const pickedTeachers = this.pickBestTeacherSetForSlot(task, d, p);
                if (pickedTeachers === null) continue;

                const score = this.scoreSlotEvenRandom(d, p, task, pickedTeachers, classObj, cIdx);
                candidates.push({ d, p, teacherIds: pickedTeachers, score });
            }
        }

        candidates.sort((a, b) => b.score - a.score);
        return candidates;
    }

    private async backtrackClass(
        classObj: Class,
        classTasks: RandomTask[],
        taskIdx: number
    ): Promise<boolean> {
        this.iterations++;
        this.classSolveIterations++;
        const now = Date.now();

        if (now - this.lastYieldTime > 50) {
            this.lastYieldTime = now;
            if (this.onProgress) {
                const totalEstimated = Math.max(1, this.tasks.length);
                const placedEstimate = this.countPlacedTasks();
                const pct = Math.min(0.99, placedEstimate / totalEstimated);
                this.onProgress(pct, `Evenly randomizing schedule for ${classObj.name}... (${this.iterations} iterations)`);
            }
            if (this.onSync && now - this.lastSyncTime >= 250) {
                this.lastSyncTime = now;
                this.onSync(JSON.parse(JSON.stringify(this.state.grid)));
            }
            await new Promise(r => setTimeout(r, 0));
        }

        if (this.aborted) return false;
        const maxPerClassIters = this.isLayoutOnlyMode() ? 2000 : 3500;
        if (this.classSolveIterations > maxPerClassIters) return false;
        if (now - this.startTime > this.timeLimit) {
            this.aborted = true;
            this.bottleneckList.add(`Time limit reached (${Math.round(this.timeLimit / 1000)} seconds).`);
            return false;
        }

        if (taskIdx >= classTasks.length) return true;

        const task = classTasks[taskIdx];
        const cIdx = this.classToIndex.get(task.classId)!;
        const validSlots = this.findValidSlots(task, classObj, cIdx, false);

        for (const slot of validSlots) {
            const scopedTask: RandomTask = { ...task, teacherIds: slot.teacherIds };
            this.applyTask(scopedTask, slot.d, slot.p, cIdx);

            const ok = await this.backtrackClass(classObj, classTasks, taskIdx + 1);
            if (ok) return true;

            this.revertTask(scopedTask, slot.d, slot.p, cIdx);
            if (this.aborted || this.classSolveIterations > maxPerClassIters) return false;
        }

        return false;
    }

    private applyTask(task: RandomTask, d: number, p: number, cIdx: number) {
        const cell: TimetableCell = {
            subjectId: task.subjectId,
            teacherId: task.teacherIds && task.teacherIds.length > 0 ? task.teacherIds[0] : '',
            teacherIds: task.teacherIds || [],
            isManual: false,
            isDouble: task.duration === 2,
            classId: task.classId
        };

        this.state.grid[task.classId][d][p] = cell;
        this.state.classDailySubjects[cIdx][d].add(task.subjectId);
        this.state.classDailyLoad[cIdx][d]++;
        if (task.isCore) this.state.classDailyCoreCount[cIdx][d]++;

        task.teacherIds.forEach(tid => {
            if (tid === 'SYSTEM') return;
            const tIdx = this.teacherToIndex.get(tid);
            if (tIdx !== undefined) {
                this.state.teacherSchedule[tIdx][d][p] = task.classId;
                this.state.teacherDailyLoad[tIdx][d]++;
                this.state.teacherWeeklyLoad[tIdx]++;
            }
        });
    }

    private revertTask(task: RandomTask, d: number, p: number, cIdx: number) {
        this.state.grid[task.classId][d][p] = null;
        if (this.computeDaySubjectCount(task.classId, d, task.subjectId) === 0) {
            this.state.classDailySubjects[cIdx][d].delete(task.subjectId);
        }
        this.state.classDailyLoad[cIdx][d]--;
        if (task.isCore) this.state.classDailyCoreCount[cIdx][d]--;

        task.teacherIds.forEach(tid => {
            if (tid === 'SYSTEM') return;
            const tIdx = this.teacherToIndex.get(tid);
            if (tIdx !== undefined) {
                this.state.teacherSchedule[tIdx][d][p] = '';
                this.state.teacherDailyLoad[tIdx][d] = Math.max(0, this.state.teacherDailyLoad[tIdx][d] - 1);
                this.state.teacherWeeklyLoad[tIdx] = Math.max(0, this.state.teacherWeeklyLoad[tIdx] - 1);
            }
        });
    }

    private moveCellWithinClass(cId: string, cIdx: number, fromD: number, fromP: number, toD: number, toP: number) {
        const cell = this.state.grid[cId][fromD][fromP];
        if (!cell) return;
        const tids = this.extractCellTeacherIds(cell);

        for (const tid of tids) {
            const tIdx = this.teacherToIndex.get(tid);
            if (tIdx !== undefined) {
                this.state.teacherSchedule[tIdx][fromD][fromP] = '';
                this.state.teacherDailyLoad[tIdx][fromD] = Math.max(0, this.state.teacherDailyLoad[tIdx][fromD] - 1);
                this.state.teacherSchedule[tIdx][toD][toP] = cId;
                this.state.teacherDailyLoad[tIdx][toD]++;
            }
        }

        this.state.grid[cId][toD][toP] = cell;
        this.state.grid[cId][fromD][fromP] = null;

        this.state.classDailyLoad[cIdx][fromD] = Math.max(0, this.state.classDailyLoad[cIdx][fromD] - 1);
        this.state.classDailyLoad[cIdx][toD]++;
        this.state.classDailySubjects[cIdx][toD].add(cell.subjectId);
        if (this.computeDaySubjectCount(cId, fromD, cell.subjectId) === 0) {
            this.state.classDailySubjects[cIdx][fromD].delete(cell.subjectId);
        }
        if (this.subjectMap.get(cell.subjectId)?.isCore) {
            this.state.classDailyCoreCount[cIdx][fromD] = Math.max(0, this.state.classDailyCoreCount[cIdx][fromD] - 1);
            this.state.classDailyCoreCount[cIdx][toD]++;
        }
    }

    private swapCellsWithinClass(cId: string, d1: number, p1: number, d2: number, p2: number) {
        const cell1 = this.state.grid[cId][d1][p1];
        const cell2 = this.state.grid[cId][d2][p2];
        const tids1 = this.extractCellTeacherIds(cell1);
        const tids2 = this.extractCellTeacherIds(cell2);

        if (!this.isLayoutOnlyMode()) {
            for (const tid of tids1) {
                const tIdx = this.teacherToIndex.get(tid);
                if (tIdx !== undefined) {
                    this.state.teacherSchedule[tIdx][d1][p1] = '';
                    this.state.teacherDailyLoad[tIdx][d1] = Math.max(0, this.state.teacherDailyLoad[tIdx][d1] - 1);
                }
            }
            for (const tid of tids2) {
                const tIdx = this.teacherToIndex.get(tid);
                if (tIdx !== undefined) {
                    this.state.teacherSchedule[tIdx][d2][p2] = '';
                    this.state.teacherDailyLoad[tIdx][d2] = Math.max(0, this.state.teacherDailyLoad[tIdx][d2] - 1);
                }
            }
        }

        this.state.grid[cId][d2][p2] = cell1;
        this.state.grid[cId][d1][p1] = cell2;

        if (!this.isLayoutOnlyMode()) {
            for (const tid of tids1) {
                const tIdx = this.teacherToIndex.get(tid);
                if (tIdx !== undefined) {
                    this.state.teacherSchedule[tIdx][d2][p2] = cId;
                    this.state.teacherDailyLoad[tIdx][d2]++;
                }
            }
            for (const tid of tids2) {
                const tIdx = this.teacherToIndex.get(tid);
                if (tIdx !== undefined) {
                    this.state.teacherSchedule[tIdx][d1][p1] = cId;
                    this.state.teacherDailyLoad[tIdx][d1]++;
                }
            }
        }
    }

    private attemptAugmentingVacancyShift(task: RandomTask, classObj: Class, cIdx: number, requireTeacher = false): boolean {
        const sub = this.subjectMap.get(task.subjectId);
        if (!sub) return false;
        const maxDaily = resolveMaxPerDay(sub);

        const validTargetDays: number[] = [];
        for (let d = 0; d < DAYS_COUNT; d++) {
            if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) < maxDaily) {
                validTargetDays.push(d);
            }
        }
        if (validTargetDays.length === 0) return false;
        shuffleInPlace(validTargetDays);

        const emptySlots: { d: number; p: number }[] = [];
        for (let d = 0; d < DAYS_COUNT; d++) {
            for (let p = 0; p < MAX_PERIODS; p++) {
                if (!this.state.grid[classObj.id]?.[d]?.[p] && !this.isMandatedFreeSlot(d, p)) {
                    emptySlots.push({ d, p });
                }
            }
        }
        if (emptySlots.length === 0) return false;
        shuffleInPlace(emptySlots);

        for (const targetDay of validTargetDays) {
            const periods = shuffleInPlace(Array.from({ length: MAX_PERIODS }, (_, i) => i));
            for (const donorP of periods) {
                const donorCell = this.state.grid[classObj.id]?.[targetDay]?.[donorP];
                if (!donorCell || donorCell.isManual || donorCell.subjectId === 'FREE' || donorCell.subjectId === 'WORSHIP') continue;
                if (donorCell.subjectId === task.subjectId) continue;

                const donorSub = this.subjectMap.get(donorCell.subjectId);
                if (!donorSub) continue;
                const donorMaxDaily = resolveMaxPerDay(donorSub);

                for (const emptySlot of emptySlots) {
                    if (emptySlot.d === targetDay) continue;
                    if (this.computeDaySubjectCount(classObj.id, emptySlot.d, donorCell.subjectId) >= donorMaxDaily) continue;

                    const donorTids = this.extractCellTeacherIds(donorCell);
                    if (!this.isLayoutOnlyMode() && donorTids.some(tid => !this.isTeacherValidAtSlot(tid, emptySlot.d, emptySlot.p, 1, classObj.id, false))) {
                        continue;
                    }

                    let taskTeachers: string[] = [];
                    if (!this.isLayoutOnlyMode() && task.candidateTeacherSets.length > 0) {
                        const chosen = this.pickBestTeacherSetForSlot(task, targetDay, donorP);
                        if (chosen && chosen.length > 0) {
                            taskTeachers = chosen;
                        } else if (requireTeacher) {
                            continue;
                        }
                    }

                    this.moveCellWithinClass(classObj.id, cIdx, targetDay, donorP, emptySlot.d, emptySlot.p);
                    this.applyTask({ ...task, teacherIds: taskTeachers }, targetDay, donorP, cIdx);
                    return true;
                }
            }
        }

        return false;
    }

    private attemptCrossClassEjectionRepair(task: RandomTask, classObj: Class, cIdx: number): boolean {
        if (this.isLayoutOnlyMode() || task.candidateTeacherSets.length === 0) return false;

        const sub = this.subjectMap.get(task.subjectId);
        if (!sub) return false;
        const maxDaily = resolveMaxPerDay(sub);

        const openTargetSlots: { d: number; p: number }[] = [];
        for (let d = 0; d < DAYS_COUNT; d++) {
            if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) >= maxDaily) continue;
            for (let p = 0; p < MAX_PERIODS; p++) {
                if (this.state.grid[classObj.id]?.[d]?.[p]) continue;
                if (this.isMandatedFreeSlot(d, p)) continue;
                if (p > 0 && this.state.grid[classObj.id]?.[d]?.[p - 1]?.subjectId === task.subjectId) continue;
                if (p < MAX_PERIODS - 1 && this.state.grid[classObj.id]?.[d]?.[p + 1]?.subjectId === task.subjectId) continue;
                openTargetSlots.push({ d, p });
            }
        }
        if (openTargetSlots.length === 0) return false;
        shuffleInPlace(openTargetSlots);

        for (const candidateSet of task.candidateTeacherSets) {
            if (candidateSet.length !== 1) continue;
            const tid = candidateSet[0];
            const tIdx = this.teacherToIndex.get(tid);
            const teacherObj = this.teacherMap.get(tid);
            if (tIdx === undefined || !teacherObj || this.state.teacherWeeklyLoad[tIdx] >= 38) continue;

            for (const slot of openTargetSlots) {
                const { d, p } = slot;
                if (teacherObj.availability?.[d]?.[p] === Availability.UNAVAILABLE) continue;

                const blockingClassId = this.state.teacherSchedule[tIdx][d][p];
                if (!blockingClassId || blockingClassId === classObj.id) continue;

                const otherCIdx = this.classToIndex.get(blockingClassId);
                if (otherCIdx === undefined) continue;

                const blockingCell = this.state.grid[blockingClassId]?.[d]?.[p];
                if (!blockingCell || blockingCell.isManual || blockingCell.subjectId === 'FREE' || blockingCell.subjectId === 'WORSHIP') continue;

                const blockingSub = this.subjectMap.get(blockingCell.subjectId);
                if (!blockingSub) continue;
                const blockingMaxDaily = resolveMaxPerDay(blockingSub);
                const blockingTids = this.extractCellTeacherIds(blockingCell);

                for (let d2 = 0; d2 < DAYS_COUNT; d2++) {
                    if (d2 !== d && this.computeDaySubjectCount(blockingClassId, d2, blockingCell.subjectId) >= blockingMaxDaily) continue;
                    for (let p2 = 0; p2 < MAX_PERIODS; p2++) {
                        if (d2 === d && p2 === p) continue;
                        if (this.state.grid[blockingClassId]?.[d2]?.[p2] || this.isMandatedFreeSlot(d2, p2)) continue;
                        if (p2 > 0 && !(d2 === d && p2 - 1 === p) && this.state.grid[blockingClassId]?.[d2]?.[p2 - 1]?.subjectId === blockingCell.subjectId) continue;
                        if (p2 < MAX_PERIODS - 1 && !(d2 === d && p2 + 1 === p) && this.state.grid[blockingClassId]?.[d2]?.[p2 + 1]?.subjectId === blockingCell.subjectId) continue;
                        if (blockingTids.some(btid => !this.isTeacherValidAtSlot(btid, d2, p2, 1, blockingClassId, false))) continue;

                        this.moveCellWithinClass(blockingClassId, otherCIdx, d, p, d2, p2);
                        if (this.isTeacherValidAtSlot(tid, d, p, 1)) {
                            this.applyTask({ ...task, teacherIds: [tid] }, d, p, cIdx);
                            return true;
                        } else {
                            this.moveCellWithinClass(blockingClassId, otherCIdx, d2, p2, d, p);
                        }
                    }
                }

                for (let d2 = 0; d2 < DAYS_COUNT; d2++) {
                    for (let p2 = 0; p2 < MAX_PERIODS; p2++) {
                        if (d2 === d && p2 === p) continue;
                        const partnerCell = this.state.grid[blockingClassId]?.[d2]?.[p2];
                        if (!partnerCell || partnerCell.isManual || partnerCell.subjectId === 'FREE' || partnerCell.subjectId === 'WORSHIP') continue;
                        if (partnerCell.subjectId === blockingCell.subjectId) continue;

                        const partnerSub = this.subjectMap.get(partnerCell.subjectId);
                        if (!partnerSub) continue;
                        if (d2 !== d) {
                            if (this.computeDaySubjectCount(blockingClassId, d2, blockingCell.subjectId) >= blockingMaxDaily) continue;
                            if (this.computeDaySubjectCount(blockingClassId, d, partnerCell.subjectId) >= resolveMaxPerDay(partnerSub)) continue;
                        }

                        if (p2 > 0 && !(d2 === d && p2 - 1 === p) && this.state.grid[blockingClassId]?.[d2]?.[p2 - 1]?.subjectId === blockingCell.subjectId) continue;
                        if (p2 < MAX_PERIODS - 1 && !(d2 === d && p2 + 1 === p) && this.state.grid[blockingClassId]?.[d2]?.[p2 + 1]?.subjectId === blockingCell.subjectId) continue;
                        if (p > 0 && !(d2 === d && p - 1 === p2) && this.state.grid[blockingClassId]?.[d]?.[p - 1]?.subjectId === partnerCell.subjectId) continue;
                        if (p < MAX_PERIODS - 1 && !(d2 === d && p + 1 === p2) && this.state.grid[blockingClassId]?.[d]?.[p + 1]?.subjectId === partnerCell.subjectId) continue;

                        const partnerTids = this.extractCellTeacherIds(partnerCell);
                        const blockingSet = new Set(blockingTids);
                        const partnerSet = new Set(partnerTids);

                        const bOk = blockingTids.every(btid => partnerSet.has(btid) || this.isTeacherValidAtSlot(btid, d2, p2, 1, blockingClassId, false));
                        const pOk = partnerTids.every(ptid => blockingSet.has(ptid) || this.isTeacherValidAtSlot(ptid, d, p, 1, blockingClassId, false));
                        if (!bOk || !pOk) continue;

                        this.swapCellsWithinClass(blockingClassId, d, p, d2, p2);
                        if (this.isTeacherValidAtSlot(tid, d, p, 1)) {
                            this.applyTask({ ...task, teacherIds: [tid] }, d, p, cIdx);
                            return true;
                        } else {
                            this.swapCellsWithinClass(blockingClassId, d, p, d2, p2);
                        }
                    }
                }
            }
        }

        return false;
    }

    private fillUnplacedTasksForClass(classObj: Class, classTasks: RandomTask[]) {
        const cIdx = this.classToIndex.get(classObj.id);
        if (cIdx === undefined) return;

        const classSubjects = getEligibleSubjectsForClass(classObj, this.subjects);

        for (const task of classTasks) {
            const sub = classSubjects.find(s => s.id === task.subjectId);
            if (!sub) continue;

            let countPlaced = 0;
            for (let d = 0; d < DAYS_COUNT; d++) {
                countPlaced += this.computeDaySubjectCount(classObj.id, d, task.subjectId);
            }
            const requiredForSub = sub.defaultPeriodCount || sub.periodsPerWeek || 3;
            if (countPlaced >= requiredForSub) continue;

            const slots = this.findValidSlots(task, classObj, cIdx, true);
            if (slots.length > 0) {
                this.applyTask({ ...task, teacherIds: slots[0].teacherIds }, slots[0].d, slots[0].p, cIdx);
                continue;
            }

            if (!this.isLayoutOnlyMode() && task.candidateTeacherSets.length > 0) {
                if (this.attemptAugmentingVacancyShift(task, classObj, cIdx, true)) continue;
                if (this.attemptCrossClassEjectionRepair(task, classObj, cIdx)) continue;
            }

            const maxDaily = resolveMaxPerDay(sub);
            let placed = false;
            const daysOrder = shuffleInPlace([0, 1, 2, 3, 4]);
            const periodsOrder = shuffleInPlace(Array.from({ length: MAX_PERIODS }, (_, i) => i));

            if (!this.isLayoutOnlyMode() && task.candidateTeacherSets.length > 0) {
                for (const d of daysOrder) {
                    if (placed) break;
                    if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) >= maxDaily) continue;
                    for (const p of periodsOrder) {
                        if (this.state.grid[classObj.id]?.[d]?.[p] || this.isMandatedFreeSlot(d, p)) continue;
                        const picked = this.pickBestTeacherSetForSlot(task, d, p);
                        if (picked && picked.length > 0) {
                            this.applyTask({ ...task, teacherIds: picked }, d, p, cIdx);
                            placed = true;
                            break;
                        }
                    }
                }
            } else if (this.isLayoutOnlyMode()) {
                for (const d of daysOrder) {
                    if (placed) break;
                    if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) >= maxDaily) continue;
                    for (const p of periodsOrder) {
                        if (this.state.grid[classObj.id]?.[d]?.[p] || this.isMandatedFreeSlot(d, p)) continue;
                        this.applyTask({ ...task, teacherIds: [] }, d, p, cIdx);
                        placed = true;
                        break;
                    }
                }
            }

            if (!placed) {
                placed = this.attemptAugmentingVacancyShift(task, classObj, cIdx, false);
            }

            if (!placed) {
                for (const d of daysOrder) {
                    if (placed) break;
                    if (this.computeDaySubjectCount(classObj.id, d, task.subjectId) >= maxDaily) continue;
                    for (const p of periodsOrder) {
                        if (!this.state.grid[classObj.id]?.[d]?.[p] && !this.isMandatedFreeSlot(d, p)) {
                            this.applyTask({ ...task, teacherIds: [] }, d, p, cIdx);
                            placed = true;
                            if (!this.isLayoutOnlyMode()) {
                                this.bottleneckList.add(`Teacher Capacity Shortage: Scheduled ${sub.name} for ${classObj.name} with unassigned faculty to avoid dropped lesson.`);
                            }
                            break;
                        }
                    }
                }
            }

            if (!placed) {
                for (const d of daysOrder) {
                    if (placed) break;
                    for (const p of periodsOrder) {
                        if (!this.state.grid[classObj.id]?.[d]?.[p] && !this.isMandatedFreeSlot(d, p)) {
                            this.applyTask({ ...task, teacherIds: [] }, d, p, cIdx);
                            placed = true;
                            break;
                        }
                    }
                }
            }
        }
    }

    private fillUnplacedTasks() {
        for (const classObj of this.classes) {
            const classTasks = this.tasks.filter(t => t.classId === classObj.id);
            if (classTasks.length > 0) {
                this.fillUnplacedTasksForClass(classObj, classTasks);
            }
        }
    }

    private repairUnassignedTeacherSlots() {
        if (this.isLayoutOnlyMode()) return;

        for (const classObj of this.classes) {
            const cId = classObj.id;
            for (let d = 0; d < DAYS_COUNT; d++) {
                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[cId]?.[d]?.[p];
                    if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
                    if (this.extractCellTeacherIds(cell).length > 0) continue;

                    const sub = this.subjectMap.get(cell.subjectId);
                    if (!sub) continue;

                    const qualified = this.teachers
                        .filter(t => isTeacherQualifiedForSubject(t, sub))
                        .sort((a, b) => {
                            const wa = this.state.teacherWeeklyLoad[this.teacherToIndex.get(a.id) ?? -1] ?? 99;
                            const wb = this.state.teacherWeeklyLoad[this.teacherToIndex.get(b.id) ?? -1] ?? 99;
                            return wa - wb;
                        });
                    if (qualified.length === 0) continue;

                    const direct = qualified.find(t => this.isTeacherValidAtSlot(t.id, d, p, 1));
                    if (direct) {
                        const tIdx = this.teacherToIndex.get(direct.id)!;
                        cell.teacherId = direct.id;
                        cell.teacherIds = [direct.id];
                        this.state.teacherSchedule[tIdx][d][p] = cId;
                        this.state.teacherDailyLoad[tIdx][d]++;
                        this.state.teacherWeeklyLoad[tIdx]++;
                        continue;
                    }

                    let rescued = false;
                    const subMaxDaily = resolveMaxPerDay(sub);

                    for (let d2 = 0; d2 < DAYS_COUNT && !rescued; d2++) {
                        for (let p2 = 0; p2 < MAX_PERIODS && !rescued; p2++) {
                            if (d2 === d && p2 === p) continue;
                            if (this.isMandatedFreeSlot(d2, p2)) continue;
                            const partner = this.state.grid[cId]?.[d2]?.[p2];
                            if (!partner || partner.isManual || partner.subjectId === 'FREE' || partner.subjectId === 'WORSHIP') continue;
                            if (partner.subjectId === cell.subjectId) continue;

                            const partnerSub = this.subjectMap.get(partner.subjectId);
                            if (!partnerSub) continue;
                            if (d2 !== d) {
                                if (this.computeDaySubjectCount(cId, d2, cell.subjectId) >= subMaxDaily) continue;
                                if (this.computeDaySubjectCount(cId, d, partner.subjectId) >= resolveMaxPerDay(partnerSub)) continue;
                            }

                            if (p2 > 0 && !(d2 === d && p2 - 1 === p) && this.state.grid[cId]?.[d2]?.[p2 - 1]?.subjectId === cell.subjectId) continue;
                            if (p2 < MAX_PERIODS - 1 && !(d2 === d && p2 + 1 === p) && this.state.grid[cId]?.[d2]?.[p2 + 1]?.subjectId === cell.subjectId) continue;
                            if (p > 0 && !(d2 === d && p - 1 === p2) && this.state.grid[cId]?.[d]?.[p - 1]?.subjectId === partner.subjectId) continue;
                            if (p < MAX_PERIODS - 1 && !(d2 === d && p + 1 === p2) && this.state.grid[cId]?.[d]?.[p + 1]?.subjectId === partner.subjectId) continue;

                            const altForCell = qualified.find(t => this.isTeacherValidAtSlot(t.id, d2, p2, 1));
                            if (!altForCell) continue;

                            const partnerTids = this.extractCellTeacherIds(partner);
                            if (!partnerTids.every(ptid => this.isTeacherValidAtSlot(ptid, d, p, 1, cId, false))) continue;

                            this.swapCellsWithinClass(cId, d, p, d2, p2);
                            const tIdx = this.teacherToIndex.get(altForCell.id)!;
                            cell.teacherId = altForCell.id;
                            cell.teacherIds = [altForCell.id];
                            this.state.teacherSchedule[tIdx][d2][p2] = cId;
                            this.state.teacherDailyLoad[tIdx][d2]++;
                            this.state.teacherWeeklyLoad[tIdx]++;
                            rescued = true;
                        }
                    }
                }
            }
        }
    }

    /**
     * Post-placement Evenness & Variety Optimizer (Zero Morning-Only Bias):
     * Swaps cells inside each class to spread every subject evenly across Morning/Midday/Afternoon,
     * eliminate period repetition, balance daily class loads, and balance teacher daily loads.
     */
    private optimizeEvenDistribution() {
        const goal = this.config.goal || 'BALANCED';
        const teacherMult = goal === 'TEACHER_FRIENDLY' ? 2.0 : 1.0;

        const computeClassPenalty = (cId: string): number => {
            let penalty = 0;

            // 1. Time-band balance per subject (Morning P1-P3 vs Midday P4-P5 vs Afternoon P6-P8)
            const subBands = new Map<string, [number, number, number]>();
            const loads: number[] = [];
            const dayCores: number[] = [];

            for (let d = 0; d < DAYS_COUNT; d++) {
                let dLoad = 0;
                let dCore = 0;
                const daySubCounts: Record<string, number> = {};

                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[cId]?.[d]?.[p];
                    if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
                    dLoad++;
                    if (this.subjectMap.get(cell.subjectId)?.isCore) dCore++;
                    daySubCounts[cell.subjectId] = (daySubCounts[cell.subjectId] || 0) + 1;

                    const b = subBands.get(cell.subjectId) || [0, 0, 0];
                    b[getTimeBand(p)]++;
                    subBands.set(cell.subjectId, b);

                    if (p < MAX_PERIODS - 1) {
                        const nextCell = this.state.grid[cId]?.[d]?.[p + 1];
                        if (nextCell?.subjectId === cell.subjectId) penalty += 220;
                    }
                }

                loads.push(dLoad);
                dayCores.push(dCore);

                for (const count of Object.values(daySubCounts)) {
                    if (count > 1) penalty += (count - 1) * 450;
                }
            }

            // Penalize skewed time-of-day clustering for any subject appearing 2+ times
            for (const [m, mid, aft] of subBands.values()) {
                const tot = m + mid + aft;
                if (tot >= 2) {
                    const ideal = tot / 3;
                    penalty += (Math.pow(m - ideal, 2) + Math.pow(mid - ideal, 2) + Math.pow(aft - ideal, 2)) * 45;
                }
            }

            // 2. Same subject in identical period index across different days
            for (let p = 0; p < MAX_PERIODS; p++) {
                const pCounts: Record<string, number> = {};
                for (let d = 0; d < DAYS_COUNT; d++) {
                    const sid = this.state.grid[cId]?.[d]?.[p]?.subjectId;
                    if (sid && sid !== 'FREE' && sid !== 'WORSHIP') {
                        pCounts[sid] = (pCounts[sid] || 0) + 1;
                    }
                }
                for (const count of Object.values(pCounts)) {
                    if (count > 1) penalty += (count - 1) * 110;
                }
            }

            // 3. Daily load & daily core balance across weekdays
            const meanLoad = loads.reduce((a, b) => a + b, 0) / DAYS_COUNT;
            const meanCore = dayCores.reduce((a, b) => a + b, 0) / DAYS_COUNT;
            for (let d = 0; d < DAYS_COUNT; d++) {
                const targetLoad = d === 4 ? Math.min(6, meanLoad) : meanLoad;
                penalty += Math.pow(loads[d] - targetLoad, 2) * 18;
                penalty += Math.pow(dayCores[d] - meanCore, 2) * 14;
            }

            return penalty;
        };

        const computeTeacherPenaltyForIds = (tIds: string[]): number => {
            if (this.isLayoutOnlyMode() || tIds.length === 0) return 0;
            let penalty = 0;
            const seen = new Set<string>();
            for (const tid of tIds) {
                if (seen.has(tid) || tid === 'SYSTEM') continue;
                seen.add(tid);
                const tIdx = this.teacherToIndex.get(tid);
                const tObj = this.teacherMap.get(tid);
                if (tIdx === undefined || !tObj) continue;

                const dayCounts = this.state.teacherDailyLoad[tIdx];
                const total = dayCounts.reduce((a, b) => a + b, 0);
                if (total === 0) continue;

                const mean = total / DAYS_COUNT;
                for (let d = 0; d < DAYS_COUNT; d++) {
                    penalty += Math.pow(dayCounts[d] - mean, 2) * 26 * teacherMult;
                    penalty += this.computeTeacherIdleGapsOnDay(tIdx, d) * 16 * teacherMult;
                    if (this.config.respectTeacherPreferences !== false) {
                        for (let p = 0; p < MAX_PERIODS; p++) {
                            if (this.state.teacherSchedule[tIdx][d][p]) {
                                const avail = tObj.availability?.[d]?.[p];
                                if (avail === Availability.AVOID) penalty += 30 * teacherMult;
                                if (avail === Availability.PREFER) penalty -= 15 * teacherMult;
                            }
                        }
                    }
                }
            }
            return penalty;
        };

        const canPlaceCellAt = (
            cId: string,
            cell: TimetableCell,
            targetD: number,
            targetP: number,
            swapPartnerCell: TimetableCell | null,
            srcD: number,
            srcP: number
        ): boolean => {
            if (this.isMandatedFreeSlot(targetD, targetP)) return false;

            const sub = this.subjectMap.get(cell.subjectId);
            if (targetD !== srcD) {
                const maxDaily = sub ? resolveMaxPerDay(sub) : 2;
                let countOnTarget = 0;
                for (let p = 0; p < MAX_PERIODS; p++) {
                    if (targetD === srcD && p === srcP) continue;
                    const c = this.state.grid[cId]?.[targetD]?.[p];
                    if (c?.subjectId === cell.subjectId) countOnTarget++;
                }
                if (swapPartnerCell && swapPartnerCell.subjectId === cell.subjectId) countOnTarget--;
                if (countOnTarget + 1 > maxDaily) return false;
            }

            if (targetP > 0) {
                const prevCell = (targetD === srcD && targetP - 1 === srcP)
                    ? swapPartnerCell
                    : this.state.grid[cId]?.[targetD]?.[targetP - 1];
                if (prevCell?.subjectId === cell.subjectId) return false;
            }
            if (targetP < MAX_PERIODS - 1) {
                const nextCell = (targetD === srcD && targetP + 1 === srcP)
                    ? swapPartnerCell
                    : this.state.grid[cId]?.[targetD]?.[targetP + 1];
                if (nextCell?.subjectId === cell.subjectId) return false;
            }

            if (!this.isLayoutOnlyMode()) {
                const tids = this.extractCellTeacherIds(cell);
                const partnerTids = new Set(this.extractCellTeacherIds(swapPartnerCell));
                const maxConsec = this.config.maxConsecutiveTeacherPeriods || 4;

                for (const tid of tids) {
                    const tIdx = this.teacherToIndex.get(tid);
                    const tObj = this.teacherMap.get(tid);
                    if (tObj?.availability?.[targetD]?.[targetP] === Availability.UNAVAILABLE) return false;

                    if (tIdx !== undefined) {
                        const occ = this.state.teacherSchedule[tIdx][targetD][targetP];
                        if (occ && occ !== cId) return false;
                        if (occ === cId && !(targetD === srcD && targetP === srcP) && !partnerTids.has(tid)) return false;

                        let consec = 1;
                        let b = targetP - 1;
                        while (b >= 0) {
                            const active = (targetD === srcD && b === srcP)
                                ? partnerTids.has(tid)
                                : Boolean(this.state.teacherSchedule[tIdx][targetD][b]);
                            if (!active) break;
                            consec++;
                            b--;
                        }
                        let f = targetP + 1;
                        while (f < MAX_PERIODS) {
                            const active = (targetD === srcD && f === srcP)
                                ? partnerTids.has(tid)
                                : Boolean(this.state.teacherSchedule[tIdx][targetD][f]);
                            if (!active) break;
                            consec++;
                            f++;
                        }
                        if (consec > maxConsec) return false;
                    }
                }
            }

            return true;
        };

        const applyTeacherDelta = (cId: string, cell: TimetableCell | null, d: number, p: number, add: boolean) => {
            if (!cell || this.isLayoutOnlyMode()) return;
            for (const tid of this.extractCellTeacherIds(cell)) {
                const tIdx = this.teacherToIndex.get(tid);
                if (tIdx === undefined) continue;
                if (add) {
                    this.state.teacherSchedule[tIdx][d][p] = cId;
                    this.state.teacherDailyLoad[tIdx][d]++;
                } else {
                    if (this.state.teacherSchedule[tIdx][d][p] === cId) {
                        this.state.teacherSchedule[tIdx][d][p] = '';
                    }
                    this.state.teacherDailyLoad[tIdx][d] = Math.max(0, this.state.teacherDailyLoad[tIdx][d] - 1);
                }
            }
        };

        for (let pass = 0; pass < 4; pass++) {
            let anyImproved = false;

            for (const classObj of shuffleInPlace([...this.classes])) {
                const cId = classObj.id;
                let currentClassPenalty = computeClassPenalty(cId);

                for (const d1 of shuffleInPlace([0, 1, 2, 3, 4])) {
                    for (const p1 of shuffleInPlace(Array.from({ length: MAX_PERIODS }, (_, i) => i))) {
                        const cell1 = this.state.grid[cId]?.[d1]?.[p1];
                        if (!cell1 || cell1.subjectId === 'WORSHIP' || cell1.subjectId === 'FREE' || cell1.isManual) continue;

                        let moved = false;
                        for (let d2 = 0; d2 < DAYS_COUNT && !moved; d2++) {
                            for (let p2 = 0; p2 < MAX_PERIODS && !moved; p2++) {
                                if (d2 === d1 && p2 === p1) continue;
                                if (this.isMandatedFreeSlot(d2, p2)) continue;
                                const cell2 = this.state.grid[cId]?.[d2]?.[p2] || null;
                                if (cell2) {
                                    if (cell2.subjectId === 'WORSHIP' || cell2.subjectId === 'FREE' || cell2.isManual) continue;
                                    if (cell1.subjectId === cell2.subjectId) continue;
                                }

                                if (!canPlaceCellAt(cId, cell1, d2, p2, cell2, d1, p1)) continue;
                                if (cell2 && !canPlaceCellAt(cId, cell2, d1, p1, cell1, d2, p2)) continue;

                                const affectedTeachers = [
                                    ...this.extractCellTeacherIds(cell1),
                                    ...this.extractCellTeacherIds(cell2)
                                ];
                                const beforeTotal = currentClassPenalty + computeTeacherPenaltyForIds(affectedTeachers);

                                applyTeacherDelta(cId, cell1, d1, p1, false);
                                applyTeacherDelta(cId, cell2, d2, p2, false);
                                this.state.grid[cId][d2][p2] = cell1;
                                this.state.grid[cId][d1][p1] = cell2;
                                applyTeacherDelta(cId, cell1, d2, p2, true);
                                applyTeacherDelta(cId, cell2, d1, p1, true);

                                const afterClassPenalty = computeClassPenalty(cId);
                                const afterTotal = afterClassPenalty + computeTeacherPenaltyForIds(affectedTeachers);

                                if (afterTotal < beforeTotal - 0.5) {
                                    currentClassPenalty = afterClassPenalty;
                                    anyImproved = true;
                                    moved = true;
                                } else {
                                    applyTeacherDelta(cId, cell1, d2, p2, false);
                                    applyTeacherDelta(cId, cell2, d1, p1, false);
                                    this.state.grid[cId][d1][p1] = cell1;
                                    this.state.grid[cId][d2][p2] = cell2;
                                    applyTeacherDelta(cId, cell1, d1, p1, true);
                                    applyTeacherDelta(cId, cell2, d2, p2, true);
                                }
                            }
                        }
                    }
                }
            }

            if (!anyImproved) break;
        }
    }

    private rebuildStateFromGrid() {
        this.state.teacherSchedule = Array.from({ length: this.teachers.length }, () =>
            Array.from({ length: DAYS_COUNT }, () => new Array(MAX_PERIODS).fill(''))
        );
        this.state.teacherDailyLoad = Array.from({ length: this.teachers.length }, () => new Array(DAYS_COUNT).fill(0));
        this.state.teacherWeeklyLoad = new Array(this.teachers.length).fill(0);
        this.state.classDailySubjects = Array.from({ length: this.classes.length }, () =>
            Array.from({ length: DAYS_COUNT }, () => new Set<string>())
        );
        this.state.classDailyLoad = Array.from({ length: this.classes.length }, () => new Array(DAYS_COUNT).fill(0));
        this.state.classDailyCoreCount = Array.from({ length: this.classes.length }, () => new Array(DAYS_COUNT).fill(0));

        for (const classObj of this.classes) {
            const cIdx = this.classToIndex.get(classObj.id);
            if (cIdx === undefined) continue;

            for (let d = 0; d < DAYS_COUNT; d++) {
                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[classObj.id]?.[d]?.[p];
                    if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;

                    this.state.classDailySubjects[cIdx][d].add(cell.subjectId);
                    this.state.classDailyLoad[cIdx][d]++;
                    if (this.subjectMap.get(cell.subjectId)?.isCore) {
                        this.state.classDailyCoreCount[cIdx][d]++;
                    }

                    this.extractCellTeacherIds(cell).forEach(tid => {
                        const tIdx = this.teacherToIndex.get(tid);
                        if (tIdx !== undefined) {
                            this.state.teacherSchedule[tIdx][d][p] = classObj.id;
                            this.state.teacherDailyLoad[tIdx][d]++;
                            this.state.teacherWeeklyLoad[tIdx]++;
                        }
                    });
                }
            }
        }
    }

    private countPlacedTasks(): number {
        let placed = 0;
        for (const cId in this.state.grid) {
            for (let d = 0; d < DAYS_COUNT; d++) {
                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[cId]?.[d]?.[p];
                    if (cell && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') placed++;
                }
            }
        }
        return placed;
    }

    private isCompleteGrid(): boolean {
        const placed = this.countPlacedTasks();
        const maxCapacityPossible = this.classes.length * TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;
        return placed >= Math.min(this.totalRequiredSlots, maxCapacityPossible);
    }

    public getReasoningReport(): ReasoningReport {
        let totalPlaced = 0;
        let morningCoreCount = 0;
        let totalCoreCount = 0;
        let prefMatches = 0;
        let totalPrefEvaluated = 0;
        let unassignedTeacherSlots = 0;

        const isClassLayoutOnly = this.isLayoutOnlyMode();

        for (const cId in this.state.grid) {
            for (let d = 0; d < DAYS_COUNT; d++) {
                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[cId][d][p];
                    if (cell && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') {
                        totalPlaced++;
                        if (this.subjectMap.get(cell.subjectId)?.isCore) {
                            totalCoreCount++;
                            if (p < 4) morningCoreCount++;
                        }
                        const tids = this.extractCellTeacherIds(cell);
                        if (!isClassLayoutOnly && tids.length === 0) unassignedTeacherSlots++;
                        tids.forEach(tid => {
                            const t = this.teacherMap.get(tid);
                            if (t) {
                                totalPrefEvaluated++;
                                const avail = t.availability?.[d]?.[p];
                                if (avail === undefined || avail === Availability.PREFER || avail === Availability.AVAILABLE) {
                                    prefMatches++;
                                }
                            }
                        });
                    }
                }
            }
        }

        let totalConfiguredRequired = 0;
        let totalMissingLessons = 0;
        let totalExcessLessons = 0;
        let totalUnassignedSlots = 0;
        let totalUnavoidableCurriculumDeficit = 0;
        let totalAvoidableUnplacedSlots = 0;
        let dailyLimitViolations = 0;
        let bandSpreadScores = 0;
        let bandEvaluatedSubjects = 0;

        const eligibleTeachingSlots = TIMETABLE_CONFIG.INSTRUCTIONAL_SLOTS;
        const classBreakdown: Record<string, ClassAllocationSummary> = {};

        for (const classObj of this.classes) {
            const classSubjects = getEligibleSubjectsForClass(classObj, this.subjects);
            const scheduledCounts = new Map<string, number>();
            const subBandCounts = new Map<string, [number, number, number]>();
            const dailyCounts: Record<number, Record<string, number>> = {};
            let classScheduled = 0;

            for (let d = 0; d < DAYS_COUNT; d++) {
                dailyCounts[d] = {};
                for (let p = 0; p < MAX_PERIODS; p++) {
                    const cell = this.state.grid[classObj.id]?.[d]?.[p];
                    if (cell && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP') {
                        classScheduled++;
                        scheduledCounts.set(cell.subjectId, (scheduledCounts.get(cell.subjectId) || 0) + 1);
                        dailyCounts[d][cell.subjectId] = (dailyCounts[d][cell.subjectId] || 0) + 1;
                        const b = subBandCounts.get(cell.subjectId) || [0, 0, 0];
                        b[getTimeBand(p)]++;
                        subBandCounts.set(cell.subjectId, b);
                    }
                }
            }

            for (const [m, mid, aft] of subBandCounts.values()) {
                const tot = m + mid + aft;
                if (tot >= 3) {
                    bandEvaluatedSubjects++;
                    const bandsOccupied = (m > 0 ? 1 : 0) + (mid > 0 ? 1 : 0) + (aft > 0 ? 1 : 0);
                    const spreadRatio = bandsOccupied === 3 ? 100 : bandsOccupied === 2 ? 78 : 40;
                    bandSpreadScores += spreadRatio;
                }
            }

            let classRequired = 0;
            let classMissing = 0;
            let classExcess = 0;
            for (const sub of classSubjects) {
                const req = sub.defaultPeriodCount || sub.periodsPerWeek || 3;
                classRequired += req;
                const scheduled = scheduledCounts.get(sub.id) || 0;
                if (scheduled < req) classMissing += req - scheduled;
                else if (scheduled > req) classExcess += scheduled - req;
            }

            const classCapacityDeficit = Math.max(0, classRequired - eligibleTeachingSlots);
            const classAvoidableMissing = Math.max(0, Math.min(classRequired, eligibleTeachingSlots) - classScheduled);
            totalUnavoidableCurriculumDeficit += classCapacityDeficit;
            totalAvoidableUnplacedSlots += classAvoidableMissing;

            for (let d = 0; d < DAYS_COUNT; d++) {
                for (const subId in dailyCounts[d]) {
                    const sub = classSubjects.find(s => s.id === subId);
                    const maxDaily = sub ? resolveMaxPerDay(sub) : 2;
                    if (dailyCounts[d][subId] > maxDaily) dailyLimitViolations++;
                }
            }

            const unassigned = Math.max(0, eligibleTeachingSlots - classScheduled);
            totalConfiguredRequired += classRequired;
            totalMissingLessons += classMissing;
            totalExcessLessons += classExcess;
            totalUnassignedSlots += unassigned;

            classBreakdown[classObj.id] = {
                eligibleSlots: eligibleTeachingSlots,
                requiredLessons: classRequired,
                additionalLessons: classExcess,
                totalScheduled: classScheduled,
                unfilledSlots: unassigned
            };
        }

        let teacherClashes = 0;
        let teacherBalanceScore = 100;

        if (!isClassLayoutOnly) {
            const teacherUsage = new Map<string, { tid: string; d: number; p: number; classes: Set<string> }>();
            for (const classObj of this.classes) {
                for (let d = 0; d < DAYS_COUNT; d++) {
                    for (let p = 0; p < MAX_PERIODS; p++) {
                        const cell = this.state.grid[classObj.id]?.[d]?.[p];
                        if (!cell || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
                        this.extractCellTeacherIds(cell).forEach(tid => {
                            const key = `${tid}\0${d}\0${p}`;
                            let entry = teacherUsage.get(key);
                            if (!entry) {
                                entry = { tid, d, p, classes: new Set<string>() };
                                teacherUsage.set(key, entry);
                            }
                            entry.classes.add(classObj.name);
                        });
                    }
                }
            }
            for (const entry of teacherUsage.values()) {
                if (entry.classes.size > 1) {
                    teacherClashes++;
                    const tObj = this.teacherMap.get(entry.tid);
                    this.bottleneckList.add(`Teacher Clash: ${tObj?.name || entry.tid} scheduled simultaneously with classes (${Array.from(entry.classes).join(', ')}) on ${DAYS[entry.d]} P${entry.p + 1}.`);
                }
            }

            let activeTeachers = 0;
            let balanceAccum = 0;
            for (let tIdx = 0; tIdx < this.teachers.length; tIdx++) {
                const weekly = this.state.teacherWeeklyLoad[tIdx];
                if (weekly === 0) continue;
                activeTeachers++;
                const counts = this.state.teacherDailyLoad[tIdx];
                const spread = Math.max(...counts) - Math.min(...counts);
                let gaps = 0;
                for (let d = 0; d < DAYS_COUNT; d++) {
                    gaps += this.computeTeacherIdleGapsOnDay(tIdx, d);
                }
                balanceAccum += Math.max(0, 100 - Math.max(0, spread - 1) * 7 - gaps * 3);
            }
            if (activeTeachers > 0) {
                teacherBalanceScore = Math.round(balanceAccum / activeTeachers);
            }
        }

        const completionRate = totalConfiguredRequired > 0
            ? Math.round((Math.max(0, totalConfiguredRequired - totalMissingLessons) / totalConfiguredRequired) * 100)
            : 100;
        const morningCoreRatio = totalCoreCount > 0 ? Math.round((morningCoreCount / totalCoreCount) * 100) : 50;
        const evennessScore = bandEvaluatedSubjects > 0 ? Math.round(bandSpreadScores / bandEvaluatedSubjects) : 100;
        const teacherPrefRate = (!isClassLayoutOnly && totalPrefEvaluated > 0) ? Math.round((prefMatches / totalPrefEvaluated) * 100) : 100;

        const hardConstraintsSatisfied =
            totalAvoidableUnplacedSlots === 0 &&
            totalExcessLessons === 0 &&
            (isClassLayoutOnly || teacherClashes === 0) &&
            dailyLimitViolations === 0;

        const unassignedPenalty = isClassLayoutOnly || totalPlaced === 0
            ? 0
            : Math.min(25, Math.round((unassignedTeacherSlots / totalPlaced) * 30));

        const baseScore = isClassLayoutOnly
            ? Math.round((completionRate * 0.65) + (evennessScore * 0.35))
            : Math.round((completionRate * 0.45) + (evennessScore * 0.25) + (teacherPrefRate * 0.15) + (teacherBalanceScore * 0.15)) - unassignedPenalty;

        const score = hardConstraintsSatisfied
            ? Math.max(0, baseScore)
            : Math.max(0, baseScore - (totalAvoidableUnplacedSlots * 15 + totalExcessLessons * 10 + teacherClashes * 15));

        const recommendations: string[] = [];
        if (isClassLayoutOnly) {
            recommendations.push('Class-Layout-Only Draft: Even Random distribution generated without faculty assignment.');
        }
        if (totalUnavoidableCurriculumDeficit > 0) {
            recommendations.push(`${totalUnavoidableCurriculumDeficit} periods exceed the 38-slot teaching capacity across classes.`);
        }
        if (totalAvoidableUnplacedSlots > 0) {
            recommendations.push(`${totalAvoidableUnplacedSlots} lessons could not be scheduled within available teaching slots.`);
        }
        if (!isClassLayoutOnly && unassignedTeacherSlots > 0) {
            recommendations.push(`${unassignedTeacherSlots} scheduled lessons have no available qualified teacher due to capacity limits.`);
        }

        return {
            score,
            goal: this.config.goal,
            distributionMode: 'EVEN_RANDOM',
            evennessScore,
            iterations: this.iterations,
            executionTimeMs: Date.now() - (this.startTime || Date.now()),
            hardConstraintsSatisfied,
            totalSlotsScheduled: totalPlaced,
            totalSlotsRequired: totalConfiguredRequired,
            totalCurriculumRequired: totalConfiguredRequired,
            totalAdditionalAllocated: totalExcessLessons,
            unavoidableCurriculumDeficit: totalUnavoidableCurriculumDeficit,
            avoidableUnplacedSlots: totalAvoidableUnplacedSlots,
            isClassLayoutOnly,
            classBreakdown,
            completionRate,
            teacherPreferenceSatisfactionRate: teacherPrefRate,
            morningCoreRatio,
            teacherBalanceScore,
            unassignedTeacherSlots,
            bottlenecks: Array.from(this.bottleneckList),
            recommendations: recommendations.length > 0
                ? recommendations
                : ['All subjects evenly and randomly distributed across Morning, Midday & Afternoon with zero clashes.'],
            summary: `Even Random Mix | Required: ${totalConfiguredRequired} | Scheduled: ${totalPlaced} | Time-Band Evenness: ${evennessScore}% | Unassigned slots: ${totalUnassignedSlots} | Teacher Balance: ${teacherBalanceScore}% | Clashes: ${teacherClashes}`
        };
    }
}
