import { Class, Subject, AcademicLevel, Teacher } from '../types';

/**
 * Normalizes subject stream identifier
 */
export function getSubjectStream(subject: Subject): 'SCIENCE' | 'BC' | 'ALL' {
  const code = (subject.code || subject.id || subject.name || '').toUpperCase();
  const name = (subject.name || '').toUpperCase();

  // Commercial / BC subjects are ALWAYS BC stream in Senior secondary
  if (code.includes('ECON') || name.includes('ECONOMICS') ||
      code.includes('YORU') || name.includes('YORUBA') ||
      code.includes('ACCO') || name.includes('ACCOUNTING') ||
      code.includes('COMM') || name.includes('COMMERCE') ||
      code.includes('GOVE') || name.includes('GOVERNMENT') ||
      code.includes('LITE') || name.includes('LITERATURE') ||
      code.includes('STOR') || name.includes('STORE MANAGEMENT') ||
      code.includes('BOOK') || name.includes('BOOK KEEPING')) {
    return 'BC';
  }

  // Pure Science subjects are ALWAYS SCIENCE stream
  if (code.includes('PHYS') || name.includes('PHYSICS') ||
      code.includes('CHEM') || name.includes('CHEMISTRY') ||
      code.includes('BIOL') || name.includes('BIOLOGY') ||
      code.includes('FURT') || name.includes('FURTHER MATH') ||
      code.includes('TECH') || name.includes('TECHNICAL DRAWING')) {
    return 'SCIENCE';
  }

  if (subject.stream) return subject.stream;

  const isCommonSsPattern =
    code.includes('MATH') ||
    /\b(MTH|JMTH)\b/.test(code) ||
    name.includes('MATH') ||
    code.includes('ENGL') ||
    /\b(ENG|JENG)\b/.test(code) ||
    name.includes('ENGLISH') ||
    code.includes('CIVI') ||
    name.includes('CIVIC');

  const category = (subject.category || '').toUpperCase();
  if (category === 'SSS_SCIENCE') {
    if (isCommonSsPattern) {
      return 'ALL';
    }
    return 'SCIENCE';
  }
  if (category === 'SSS_BC') {
    if (isCommonSsPattern) {
      return 'ALL';
    }
    return 'BC';
  }

  // Common SS subjects
  if (code.startsWith('MATH') || code.startsWith('MTH') ||
      code.startsWith('ENGL') || code.startsWith('ENG') ||
      code.startsWith('CIVI') || code.startsWith('CIV') ||
      isCommonSsPattern) {
    return 'ALL';
  }

  // Science stream subjects
  if (code.startsWith('PHYS') || code.startsWith('PHY') || name.includes('PHYSICS') ||
      code.startsWith('CHEM') || code.startsWith('CHM') || name.includes('CHEMISTRY') ||
      code.startsWith('BIOL') || code.startsWith('BIO') || name.includes('BIOLOGY') ||
      code.startsWith('FURT') || code.startsWith('FUR') || name.includes('FURTHER MATH') ||
      code.startsWith('TECH') || code.startsWith('TD') || name.includes('TECHNICAL DRAWING')) {
    return 'SCIENCE';
  }

  // BC stream subjects
  if (code.startsWith('LITE') || code.startsWith('LIT') || name.includes('LITERATURE') ||
      code.startsWith('ECON') || code.startsWith('ECO') || name.includes('ECONOMICS') ||
      code.startsWith('ACCO') || code.startsWith('ACC') || name.includes('ACCOUNTING') ||
      code.startsWith('DGT') || name.includes('DGT') ||
      code.startsWith('STOR') || code.startsWith('STR') || name.includes('STORE MANAGEMENT') ||
      code.startsWith('BOOK') || code.startsWith('BK') || name.includes('BOOK KEEPING') ||
      code.startsWith('YORU') || code.startsWith('YOR') || name.includes('YORUBA') ||
      code.startsWith('IRS') || code.startsWith('CRS') || code.startsWith('REL') || name.includes('IRS') || name.includes('CRS') ||
      code.startsWith('GOVE') || code.startsWith('GOV') || name.includes('GOVERNMENT') ||
      code.startsWith('COMM') || code.startsWith('COM') || name.includes('COMMERCE')) {
    return 'BC';
  }

  return 'ALL';
}

/**
 * Normalizes class stream identifier
 */
export function getClassStream(classObj: Class): 'SCIENCE' | 'BC' | 'GENERAL' {
  if (classObj.stream) return classObj.stream;

  const category = (classObj.category || '').toUpperCase();
  if (category === 'SSS_SCIENCE') return 'SCIENCE';
  if (category === 'SSS_BC') return 'BC';

  const id = (classObj.id || '').toUpperCase();
  const name = (classObj.name || '').toUpperCase();

  // Combined BC streams: SS1BC, SS2BC, SS3BC
  if (id.includes('BC') || name.includes('BC')) {
    return 'BC';
  }

  // A / Science streams: SS1A1, SS1A2, SS2A1, etc.
  if (/SS\d+A\d*/i.test(id) || /SS\d+A\d*/i.test(name) || id.includes('SCI') || name.includes('SCIENCE')) {
    return 'SCIENCE';
  }

  return 'GENERAL';
}

/**
 * Checks if a subject is strictly eligible for a given class.
 * Works generically across all schools while enforcing strict SS curriculum separation.
 */
export function isSubjectEligibleForClass(
  subject: Subject,
  classObj: Class,
  isOtaSchool: boolean = true
): boolean {
  // 1. Explicit exclusion: Geography (GEOG) is NOT part of the OTA Total Academy SS curriculum
  if (isOtaSchool) {
    const code = (subject.code || subject.id || subject.name || '').toUpperCase();
    const name = (subject.name || '').toUpperCase();
    if (code.startsWith('GEOG') || code.startsWith('GEO') || name.includes('GEOGRAPHY')) {
      return false;
    }
  }

  // 2. Class explicit subject whitelist (if configured)
  if (classObj.eligibleSubjectIds && classObj.eligibleSubjectIds.length > 0) {
    if (!classObj.eligibleSubjectIds.includes(subject.id)) {
      return false;
    }
    if (subject.eligibleClassIds && subject.eligibleClassIds.length > 0) {
      return subject.eligibleClassIds.includes(classObj.id);
    }
    return true;
  }

  // 3. Subject explicit class whitelist (if configured)
  if (subject.eligibleClassIds && subject.eligibleClassIds.length > 0) {
    return subject.eligibleClassIds.includes(classObj.id);
  }

  // 4. Academic Level Match (JUNIOR vs SENIOR)
  const classLevel: AcademicLevel = classObj.level || 
    (classObj.category === 'JSS' || classObj.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
  const subjectLevel: AcademicLevel = subject.level || 
    (subject.category === 'JSS' || subject.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');

  // If level does not match and subject category is not ALL, reject
  if (subject.category !== 'ALL' && classLevel !== subjectLevel) {
    return false;
  }

  // Junior classes: only accept Junior subjects or ALL
  if (classLevel === 'JUNIOR') {
    return subjectLevel === 'JUNIOR' || subject.category === 'JSS' || subject.category === 'ALL';
  }

  // 5. Senior Classes: Stream Eligibility Check
  const classStream = getClassStream(classObj); // 'SCIENCE' | 'BC' | 'GENERAL'

  const subCodeUpper = (subject.code || subject.id || subject.name || '').toUpperCase();
  const subNameUpper = (subject.name || '').toUpperCase();

  // STRICT RULE: Commercial / BC subjects MUST NEVER be taught in Science ("A") classes!
  // Economics, Yoruba, Accounting, Commerce, Literature in English, Government, Store Management, Book Keeping are strictly for BC classes.
  if (classStream === 'SCIENCE') {
    if (
      subCodeUpper.includes('ECON') || subNameUpper.includes('ECONOMICS') ||
      subCodeUpper.includes('YORU') || subNameUpper.includes('YORUBA') ||
      subCodeUpper.includes('ACCO') || subNameUpper.includes('ACCOUNTING') ||
      subCodeUpper.includes('COMM') || subNameUpper.includes('COMMERCE') ||
      subCodeUpper.includes('GOVE') || subNameUpper.includes('GOVERNMENT') ||
      subCodeUpper.includes('LITE') || subNameUpper.includes('LITERATURE') ||
      subCodeUpper.includes('STOR') || subNameUpper.includes('STORE MANAGEMENT') ||
      subCodeUpper.includes('BOOK') || subNameUpper.includes('BOOK KEEPING')
    ) {
      return false;
    }
  }

  // Vice versa: Pure Science subjects MUST NEVER be taught in BC classes!
  // Physics, Chemistry, Biology, Technical Drawing, Further Maths are strictly for Science ("A") classes.
  if (classStream === 'BC') {
    if (
      subCodeUpper.includes('PHYS') || subNameUpper.includes('PHYSICS') ||
      subCodeUpper.includes('CHEM') || subNameUpper.includes('CHEMISTRY') ||
      subCodeUpper.includes('BIOL') || subNameUpper.includes('BIOLOGY') ||
      subCodeUpper.includes('FURT') || subNameUpper.includes('FURTHER MATH') ||
      subCodeUpper.includes('TECH') || subNameUpper.includes('TECHNICAL DRAWING')
    ) {
      return false;
    }
  }

  // ID-based stream affiliation check
  if (subject.id.endsWith('_sci')) {
    return classStream === 'SCIENCE';
  }
  if (subject.id.endsWith('_bc')) {
    return classStream === 'BC';
  }

  // If subject has explicit stream defined by administrator:
  if (subject.stream === 'SCIENCE') {
    return classStream === 'SCIENCE';
  }
  if (subject.stream === 'BC') {
    return classStream === 'BC';
  }

  // If subject has explicit stream-specific category:
  const subCat = (subject.category || '').toUpperCase();
  if (subCat === 'SSS_SCIENCE') {
    return classStream === 'SCIENCE';
  }
  if (subCat === 'SSS_BC') {
    return classStream === 'BC';
  }

  // Fallback to normalized subStream pattern
  const subStream = getSubjectStream(subject);
  if (subStream === 'SCIENCE') {
    return classStream === 'SCIENCE';
  }
  if (subStream === 'BC') {
    return classStream === 'BC';
  }

  // Common subjects with stream: 'ALL' apply to both
  return true;
}

/**
 * Retrieves the exact filtered pool of subjects eligible for a given class.
 */
export function getEligibleSubjectsForClass(
  classObj: Class,
  allSubjects: Subject[],
  isOtaSchool: boolean = true
): Subject[] {
  return allSubjects.filter(sub => isSubjectEligibleForClass(sub, classObj, isOtaSchool));
}

/**
 * Single source of truth for maximum daily occurrences of a subject.
 * Explicitly configured maxPerDay takes precedence.
 * If unspecified, subjects requiring 5+ periods/week default to 2/day; others default to 1/day.
 */
export function resolveMaxPerDay(sub: Subject): number {
  if (typeof sub.maxPerDay === 'number' && sub.maxPerDay > 0) {
    return sub.maxPerDay;
  }
  const weekly = sub.defaultPeriodCount || sub.periodsPerWeek || 3;
  return weekly >= 5 ? 2 : 1;
}

/**
 * Safe, robust qualification check matching canonical IDs and normalized legacy codes/names
 * without creating spurious cross-subject false positives.
 */
export function isTeacherQualifiedForSubject(teacher: Teacher, sub: Subject): boolean {
  if (!teacher || !teacher.subjectsTaught || !Array.isArray(teacher.subjectsTaught)) {
    return false;
  }
  // 1. Direct canonical subject ID match
  if (teacher.subjectsTaught.includes(sub.id)) {
    return true;
  }
  // 2. Case-insensitive / code / name normalized match for legacy or imported records
  const subCode = (sub.code || '').toUpperCase().trim();
  const subName = (sub.name || '').toUpperCase().trim();
  const subIdUpper = sub.id.toUpperCase().trim();

  return teacher.subjectsTaught.some(st => {
    if (!st || typeof st !== 'string') return false;
    const cleanSt = st.toUpperCase().trim();
    if (cleanSt === subIdUpper) return true;
    if (subCode && cleanSt === subCode) return true;
    if (subName && cleanSt === subName) return true;
    return false;
  });
}

const EXCLUDED_SLASH_CODES = new Set(['N/A', 'A/B', 'P/E', 'C/O', 'W/O', 'I/O']);

/**
 * Counts how many simultaneous teachers a split/"slash" subject allows per class slot:
 * - e.g. MKT/YOR -> 2
 * - e.g. LITE/ACCT -> 2
 * - e.g. IRS/CRS/COMM -> 3
 * - e.g. IRS / CRS -> 2
 * - e.g. Agric / FM -> 2
 * Standalone subjects return 1.
 */
export function detectSlashSubjectTeacherCount(
  subject?: Partial<Subject> | null,
  subjectIdOrCode?: string
): number {
  const id = (subject?.id || subjectIdOrCode || '').trim().toLowerCase();
  const code = (subject?.code || '').trim().toUpperCase();
  const name = (subject?.name || '').trim().toUpperCase();

  const countSlashSegments = (raw: string): number => {
    const cleaned = raw.trim().toUpperCase();
    if (!cleaned || !cleaned.includes('/') || EXCLUDED_SLASH_CODES.has(cleaned)) return 0;
    const parts = cleaned
      .split('/')
      .map(p => p.replace(/[^A-Z0-9\s]/g, '').trim())
      .filter(p => p.replace(/\s+/g, '').length >= 2);
    const unique = new Set(parts);
    return unique.size >= 2 ? Math.min(6, unique.size) : 0;
  };

  let count = Math.max(
    countSlashSegments(code),
    countSlashSegments(name),
    countSlashSegments((subjectIdOrCode || '').trim().toUpperCase())
  );

  // Known dual-teacher subject IDs & keyword pairs
  if (id === 'rel_jss' || id === 'rel_bc' || id === 'fur_sci') {
    count = Math.max(count, 2);
  }

  const hay = `${id.toUpperCase()} ${code} ${name}`;

  // Religious Studies pairs/trios (IRS / CRS, IRS/CRS/COMM, etc.)
  const hasIrs = /\bIRS\b/.test(hay) || hay.includes('ISLAMIC');
  const hasCrs = /\bCRS\b/.test(hay) || /\bCRK\b/.test(hay) || hay.includes('CHRISTIAN');
  if (hasIrs && hasCrs) {
    count = Math.max(count, 2);
  }
  if (/IRS\s*[\/&,\-]\s*CRS|CRS\s*[\/&,\-]\s*IRS/i.test(hay)) {
    count = Math.max(count, 2);
  }

  // Dual Agric / Further Maths pair: Agric / FM, Further Maths / Agric, AGR/FM, FM/AGRIC, etc.
  const hasAgric = /\bAGRIC(?:ULTUR(?:E|AL))?\b/.test(hay) || /\bAGR\b/.test(hay);
  const hasFm =
    /\bFM\b/.test(hay) ||
    /\bF\.?\s*M\.?\b/.test(hay) ||
    /\bF\/M\b/.test(hay) ||
    /\bFURT(?:HER)?\b/.test(hay) ||
    /FURTHER\s+MATH(?:S|EMATICS)?/.test(hay);
  if (hasAgric && hasFm) {
    count = Math.max(count, 2);
  }

  return count >= 2 ? count : 1;
}

/**
 * Checks whether a subject represents a concurrent split/co-taught subject
 * where 2 or more teachers teach parallel groups simultaneously in the same class period:
 * - Slash subjects: MKT/YOR (2), LITE/ACCT (2), IRS/CRS/COMM (3), etc.
 * - IRS / CRS (`rel_jss`, `rel_bc`, etc.)
 * - Agric / FM (`fur_sci`, `Agric / FM`, etc.)
 */
export function isDualTeacherReligiousSubject(
  subject?: Partial<Subject> | null,
  subjectIdOrCode?: string
): boolean {
  return getMaxTeachersPerSubjectSlot(subject, subjectIdOrCode) >= 2;
}

/**
 * Maximum simultaneous teachers permitted in one class slot:
 * - 1 for standard standalone subjects
 * - 2 for dual slash subjects (e.g. IRS / CRS, Agric / FM, MKT/YOR, LITE/ACCT)
 * - 3 for triple slash subjects (e.g. IRS/CRS/COMM)
 * - Respects explicit `subject.maxTeachers` while never under-counting slash segments.
 */
export function getMaxTeachersPerSubjectSlot(
  subject?: Partial<Subject> | null,
  subjectIdOrCode?: string
): number {
  const detected = detectSlashSubjectTeacherCount(subject, subjectIdOrCode);
  const explicit =
    typeof subject?.maxTeachers === 'number' && Number.isFinite(subject.maxTeachers) && subject.maxTeachers >= 1
      ? Math.min(6, Math.floor(subject.maxTeachers))
      : 0;

  if (detected >= 2 || explicit >= 2) {
    return Math.max(detected, explicit);
  }
  if (subject?.allowCoTeaching === true) {
    return 2;
  }
  return 1;
}

/**
 * Checks whether a teacher has already selected a subject in a specific class,
 * respecting per-class assignments when configured and matching IDs/codes/names safely.
 */
export function isTeacherAssignedToSubjectInClass(
  teacher: Partial<Teacher>,
  classId: string,
  subject: Pick<Subject, 'id' | 'code' | 'name'>
): boolean {
  if (!teacher || !Array.isArray(teacher.assignedClasses) || !teacher.assignedClasses.includes(classId)) {
    return false;
  }
  const subsForClass = teacher.classSubjects?.[classId] ?? teacher.subjectsTaught ?? [];
  if (!Array.isArray(subsForClass) || subsForClass.length === 0) return false;

  const subIdUpper = (subject.id || '').trim().toUpperCase();
  const subCodeUpper = (subject.code || '').trim().toUpperCase();
  const subNameUpper = (subject.name || '').trim().toUpperCase();

  return subsForClass.some(tok => {
    if (!tok || typeof tok !== 'string') return false;
    const clean = tok.trim().toUpperCase();
    if (clean === subIdUpper) return true;
    if (subCodeUpper && clean === subCodeUpper) return true;
    if (subNameUpper && clean === subNameUpper) return true;
    return false;
  });
}

export interface ClassLoadInfo {
  classId: string;
  className: string;
  periods: number;
  subjectCount: number;
  remaining: number;
}

export interface CohortLoadSummary {
  perClassLoads: ClassLoadInfo[];
  minAssigned: number;
  maxAssigned: number;
  minRemaining: number;
  maxRemaining: number;
  hasVariance: boolean;
  groups: { label: string; periods: number; remaining: number; classIds: string[] }[];
}

export function getSubjectTargetClasses(
  subject: Subject,
  allClasses: Class[],
  isOtaSchool: boolean = true
): Class[] {
  return allClasses.filter(c => isSubjectEligibleForClass(subject, c, isOtaSchool));
}

export function computeClassesWeeklyLoadSummary(
  targetClasses: Class[],
  allSubjects: Subject[],
  teachingCapacity: number = 38,
  isOtaSchool: boolean = true
): CohortLoadSummary {
  const perClassLoads: ClassLoadInfo[] = targetClasses.map(c => {
    const eligible = getEligibleSubjectsForClass(c, allSubjects, isOtaSchool);
    const periods = eligible.reduce((sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 0), 0);
    return {
      classId: c.id,
      className: c.name,
      periods,
      subjectCount: eligible.length,
      remaining: teachingCapacity - periods
    };
  });

  if (perClassLoads.length === 0) {
    return {
      perClassLoads: [],
      minAssigned: 0,
      maxAssigned: 0,
      minRemaining: teachingCapacity,
      maxRemaining: teachingCapacity,
      hasVariance: false,
      groups: []
    };
  }

  const periodsList = perClassLoads.map(item => item.periods);
  const minAssigned = Math.min(...periodsList);
  const maxAssigned = Math.max(...periodsList);

  const groupMap = new Map<string, { periods: number; remaining: number; classNames: string[]; classIds: string[] }>();
  for (const item of perClassLoads) {
    const key = String(item.periods);
    const existing = groupMap.get(key);
    if (existing) {
      existing.classNames.push(item.className);
      existing.classIds.push(item.classId);
    } else {
      groupMap.set(key, {
        periods: item.periods,
        remaining: item.remaining,
        classNames: [item.className],
        classIds: [item.classId]
      });
    }
  }

  const groups = Array.from(groupMap.values()).map(g => ({
    label:
      g.classNames.length <= 3
        ? g.classNames.join(', ')
        : `${g.classNames.slice(0, 2).join(', ')} +${g.classNames.length - 2} more`,
    periods: g.periods,
    remaining: g.remaining,
    classIds: g.classIds
  }));

  return {
    perClassLoads,
    minAssigned,
    maxAssigned,
    minRemaining: teachingCapacity - maxAssigned,
    maxRemaining: teachingCapacity - minAssigned,
    hasVariance: minAssigned !== maxAssigned,
    groups
  };
}

export function formatSubjectScopeLabel(
  subject: Subject,
  allClasses: Class[],
  isOtaSchool: boolean = true
): string {
  if (subject.eligibleClassIds && subject.eligibleClassIds.length > 0) {
    const targeted = allClasses.filter(c => subject.eligibleClassIds!.includes(c.id));
    if (targeted.length === 0) {
      return `Targets ${subject.eligibleClassIds.length} class ID(s)`;
    }
    const targetNames = targeted.map(c => c.name);
    const isJunior = (c: Class) => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR';
    const js2And3 = allClasses.filter(c => isJunior(c) && /^JS[23]/i.test(c.name || c.id));
    if (js2And3.length > 0 && targeted.length === js2And3.length && targeted.every(c => /^JS[23]/i.test(c.name || c.id))) {
      return `JSS 2 & JSS 3 (${targeted.length} classes)`;
    }
    const ss3All = allClasses.filter(c => !isJunior(c) && /^SS3/i.test(c.name || c.id));
    if (ss3All.length > 0 && targeted.length === ss3All.length && targeted.every(c => /^SS3/i.test(c.name || c.id))) {
      return `All SS3 (${targetNames.join(', ')})`;
    }
    const ss3Sci = ss3All.filter(c => getClassStream(c) === 'SCIENCE');
    if (ss3Sci.length > 0 && targeted.length === ss3Sci.length && targeted.every(c => getClassStream(c) === 'SCIENCE' && /^SS3/i.test(c.name || c.id))) {
      return `SS3 Science (${targetNames.join(', ')})`;
    }
    if (targetNames.length <= 3) {
      return targetNames.join(', ');
    }
    return `${targetNames.slice(0, 3).join(', ')} +${targetNames.length - 3} more`;
  }

  const level: AcademicLevel = subject.level || (subject.category === 'JSS' || subject.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');
  if (level === 'JUNIOR') {
    const jCount = allClasses.filter(c => (c.level || (c.category === 'JSS' || c.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')) === 'JUNIOR').length;
    return jCount > 0 ? `All Junior Classes (${jCount})` : 'All Junior Classes';
  }
  const stream = subject.stream || (subject.category === 'SSS_SCIENCE' || subject.id.endsWith('_sci') ? 'SCIENCE' : subject.category === 'SSS_BC' || subject.id.endsWith('_bc') ? 'BC' : getSubjectStream(subject));
  if (stream === 'SCIENCE') return 'A / Science Classes Only';
  if (stream === 'BC') return 'Combined BC Classes Only';
  const eligibleCount = getSubjectTargetClasses(subject, allClasses, isOtaSchool).length;
  return eligibleCount > 0 ? `Common to All Senior (${eligibleCount})` : 'Common to All Senior Classes';
}


