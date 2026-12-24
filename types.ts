
export enum UserRole {
  TEACHER = 'TEACHER',
  ADMIN = 'ADMIN',
}

export enum Availability {
  AVAILABLE = 'AVAILABLE',
  PREFER = 'PREFER',
  AVOID = 'AVOID',
  UNAVAILABLE = 'UNAVAILABLE',
}

export type AdminTier = 'SUPER_ADMIN' | 'ACADEMIC_ADMIN' | 'DEPT_ADMIN' | 'SUPPORT_ADMIN';

export type OptimizationGoal = 'BALANCED' | 'TEACHER_FRIENDLY' | 'STUDENT_FRIENDLY';

export interface StyleConfig {
  allowMorningDoubles: boolean;
  heavySubjectLimitPerDay: number;
  scienceConsecutiveAllowed: boolean;
  fridayRelaxation: boolean;
}

export type SolverStrategy = 'CONSTRAINED_FIRST' | 'BALANCED_INTERLEAVE' | 'TEACHER_SPREAD';

export type DistributionMode = 'CORE_MORNING' | 'EVEN_RANDOM';

export interface GeneratorConfig {
  goal: OptimizationGoal;
  forceSinglePeriods: boolean;
  style?: StyleConfig;
  preserveManualEdits?: boolean;
  maxConsecutiveTeacherPeriods?: number;
  maxWeeklyPeriodsPerTeacher?: number;
  respectTeacherPreferences?: boolean;
  prioritizeCoreMorning?: boolean;
  classLayoutOnly?: boolean;
  solverStrategy?: SolverStrategy;
  distributionMode?: DistributionMode;
}

export interface ClassAllocationSummary {
  eligibleSlots: number;
  requiredLessons: number;
  additionalLessons: number;
  totalScheduled: number;
  unfilledSlots: number;
}

export interface ReasoningReport {
  score: number; // 0 - 100 overall timetable efficiency
  goal?: OptimizationGoal;
  distributionMode?: DistributionMode;
  evennessScore?: number; // 0 - 100 time-band & day distribution balance
  iterations?: number;
  executionTimeMs?: number;
  hardConstraintsSatisfied: boolean;
  totalSlotsScheduled: number;
  totalSlotsRequired: number;
  totalCurriculumRequired?: number;
  totalAdditionalAllocated?: number;
  unavoidableCurriculumDeficit?: number;
  avoidableUnplacedSlots?: number;
  isClassLayoutOnly?: boolean;
  classBreakdown?: Record<string, ClassAllocationSummary>;
  completionRate: number; // %
  teacherPreferenceSatisfactionRate: number; // %
  morningCoreRatio: number; // %
  teacherBalanceScore?: number; // 0 - 100 daily load evenness & gap minimization
  unassignedTeacherSlots?: number; // count of lessons without faculty assigned
  bottlenecks: string[];
  recommendations: string[];
  summary: string;
  classAudits?: Record<string, ClassAuditReport>;
  feasibilityReport?: FeasibilityReport;
}

export type ClassCompletionStatus = 'COMPLETE' | 'INCOMPLETE' | 'IMPOSSIBLE_CONFIGURATION' | 'GENERATION_FAILED';

export interface ClassSubjectAudit {
  id: string;
  name: string;
  code: string;
  required: number;
  scheduled: number;
  missing: number;
  excess: number;
}

export interface ClassAuditReport {
  classId: string;
  className: string;
  level: string;
  stream: string;
  status: ClassCompletionStatus;
  requiredLessons: number;
  scheduledLessons: number;
  missingLessons: number;
  emptySlots: number;
  subjectAudits: ClassSubjectAudit[];
  missingSubjects: ClassSubjectAudit[];
  excessSubjects: ClassSubjectAudit[];
  skippedSubjects: ClassSubjectAudit[];
  teacherClashes: string[];
  classClashes: string[];
  lockedViolations: string[];
  reservedViolations: string[];
  dailyLimitViolations: string[];
  details: string;
}

export interface ClassFeasibility {
  classId: string;
  className: string;
  level: string;
  stream: string;
  status: 'FEASIBLE' | 'OVERALLOCATED' | 'IMPOSSIBLE';
  availableSlots: number;
  reservedSlots: number;
  lockedSlots: number;
  requiredLessons: number;
  excessLessons: number;
  freeSlots: number;
  issues: string[];
  subjectBreakdown: {
    subjectId: string;
    subjectName: string;
    code: string;
    required: number;
    maxPerDay: number;
    lockedCount: number;
    qualifiedTeachersCount: number;
  }[];
}

export interface FeasibilityReport {
  isFeasible: boolean;
  allClassesFeasible: boolean;
  classes: Record<string, ClassFeasibility>;
  overallocatedClasses: ClassFeasibility[];
  impossibleClasses: ClassFeasibility[];
  facultyBottlenecks: string[];
  summary: string;
}

export interface School {
  id: string;
  name: string;
  shortName?: string;
  code?: string;
  motto?: string;
  logo?: string;
  themeColor?: string;
  address?: string;
  isOta?: boolean; // Flag to identify OTA Total Academy
  isDefault?: boolean;
  createdAt?: number;
  adminEmail?: string;
  adminPhone?: string;
  accreditationNumber?: string;
  registeredBy?: string;
  registeredAt?: number;
  updatedAt?: number;
  status?: 'ACTIVE' | 'ARCHIVED';
}

export interface AppSettings {
  // Identity
  schoolName: string;
  currentSession: string;
  currentTerm: '1st Term' | '2nd Term' | '3rd Term';
  term?: string;

  // Bell Schedule / Time Config (computed dynamically across grids, exports & iCal)
  schoolStartTime: string;     // HH:mm e.g. '08:05'
  periodDuration: number;      // minutes e.g. 40
  breakDurationShort: number;  // minutes after P4 e.g. 15
  breakDurationLong: number;   // minutes after P7 e.g. 30

  // Real Solver & Faculty Constraints
  maxConsecutiveTeacherPeriods: number;   // 2..6
  maxWeeklyPeriodsPerTeacher: number;     // 10..38
  defaultDistributionMode: DistributionMode; // 'CORE_MORNING' | 'EVEN_RANDOM'
  defaultOptimizationGoal: OptimizationGoal; // 'BALANCED' | 'TEACHER_FRIENDLY' | 'STUDENT_FRIENDLY'
  respectTeacherPreferences: boolean;
  fridayRelaxation: boolean;
}

export interface HistoryEntry {
  id: string;
  timestamp: number;
  action: string;
  user: string;
  snapshot: TimetableGrid;
}

export type AcademicLevel = 'JUNIOR' | 'SENIOR';

export interface Subject {
  id: string;
  name: string;
  code?: string;
  category: 'JUNIOR' | 'SENIOR' | 'JSS' | 'SSS_SCIENCE' | 'SSS_BC' | 'ALL';
  level?: AcademicLevel; // Explicit Junior vs Senior level
  stream?: 'SCIENCE' | 'BC' | 'ALL'; // SS curriculum stream eligibility: SCIENCE (A), BC (Combined BC), or ALL (Common)
  eligibleClassIds?: string[]; // Specific class IDs eligible for this subject
  isCore: boolean;
  defaultPeriodCount: number; // Number of times this subject appears per week (frequency)
  maxPerDay?: number; // Times in a day (e.g. 1 per day, 2 for double period)
  periodsPerWeek?: number; // Normalized alias
  allowCoTeaching?: boolean; // Allows 2 concurrent teachers (e.g. IRS / CRS, Agric / FM)
  maxTeachers?: number; // Maximum simultaneous teachers allowed for a single class slot (default 1; 2 for IRS / CRS and Agric / FM)
  preferredTeacherId?: string;
  assignedTeacherIds?: string[];
  color?: string;
}

export interface Class {
  id: string;
  name: string;
  category: 'JUNIOR' | 'SENIOR' | 'JSS' | 'SSS_SCIENCE' | 'SSS_BC';
  level?: AcademicLevel; // Explicit Junior vs Senior level
  stream?: 'SCIENCE' | 'BC' | 'GENERAL'; // Academic stream (e.g. Science/A vs Combined BC)
  eligibleSubjectIds?: string[]; // Specific subject IDs explicitly eligible for this class
  gradeLevel?: number;
  assignedTeacherId?: string;
  roomNumber?: string;
}

export interface SlotBudgetInfo {
  level: AcademicLevel;
  totalSlots: number; // e.g. 40
  assignedSlots: number; // sum of periods per week for all subjects in this level
  remainingSlots: number; // totalSlots - assignedSlots
  isOverallocated: boolean;
  isBalanced: boolean;
  subjectsCount: number;
}

export interface AIFixSuggestion {
  id: string;
  type: 'SLOT_OVERLOAD' | 'TEACHER_BOTTLENECK' | 'SLOT_DEFICIT' | 'SUBJECT_CLASH' | 'OPTIMIZATION';
  level: AcademicLevel;
  title: string;
  description: string;
  severity: 'CRITICAL' | 'WARNING' | 'SUGGESTION';
  recommendedAction: string;
  autoFixPayload?: {
    subjectAdjustments?: { subjectId: string; newPeriodCount: number; reason: string }[];
    teacherAssignments?: { subjectId: string; classId?: string; teacherId: string }[];
    classSlotTarget?: number;
  };
}

export interface Room {
  id: string;
  name: string;
  capacity: number;
  type?: 'CLASSROOM' | 'LAB' | 'HALL' | 'FIELD';
  category?: string;
  features?: string[];
  description?: string;
}

export interface ExamSession {
  id: string;
  subjectId: string;
  classId: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  roomId?: string;
  supervisorTeacherId?: string;
  notes?: string;
}

export interface AdminUser {
  id: string;
  username: string;
  password: string; // Hash or encrypted
  name: string;
  tier: AdminTier;
  department?: 'JSS' | 'SSS_SCIENCE' | 'SSS_BC'; // For Tier 3 restrictions
  lastActive?: number;
  profilePicture?: string;
  mustChangePassword?: boolean;
  darkMode?: boolean;
}

export interface NotificationPreferences {
  newRequests: boolean;
  timetableUpdates: boolean;
  adminMessages: boolean;
  chatMessages: boolean;
  emailNotifications?: boolean;
}

export type TeacherThemeId =
  | 'white_blue'
  | 'obsidian_purple'
  | 'midnight_cyan'
  | 'lavender_mist'
  | 'emerald_mint'
  | 'rose_quartz'
  | 'amber_ivory';

export interface Teacher {
  id: string;
  name: string;
  username: string;
  password?: string;
  recoveryCode: string;
  subjectsTaught: string[];
  assignedClasses: string[];
  classSubjects?: Record<string, string[]>;
  jambSubjectIds?: string[];
  availability: Record<number, Record<number, Availability>>;
  maxPeriodsPerWeek?: number;
  isCompleted: boolean;
  preferences?: NotificationPreferences;
  // Profile Fields
  bio?: string;
  contactEmail?: string;
  contactPhone?: string;
  profilePicture?: string; // Base64 string
  lastActive?: number;
  mustChangePassword?: boolean;
  calendarToken?: string;
  darkMode?: boolean;
  uiTheme?: TeacherThemeId;
  // Multi-school & Anti-Imposter Verification Fields
  schoolId?: string;
  emailVerified?: boolean;
  isApproved?: boolean; // false until approved by school admin
  approvalStatus?: 'APPROVED' | 'PENDING' | 'REJECTED';
  rejectionReason?: string;
  registeredAt?: number;
  updatedAt?: number;
  isTestRecord?: boolean;
  isSyntheticTest?: boolean;
}

export type PersonalSlotClashKind =
  | 'INTER_CLASH'
  | 'EXTRA_CLASH_MULTI_TEACHER'
  | 'EXTRA_CLASH_MULTI_SUBJECT';

export interface PersonalSlotOccurrence {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode?: string;
}

export interface TimetableCell {
  subjectId: string;
  teacherId: string; // Primary teacher (or SYSTEM)
  teacherIds?: string[]; // For concurrent subjects (e.g. IRS/CRS)
  note?: string;
  isDouble?: boolean;
  isManual?: boolean; // Track if admin manually placed this
  isSubstitute?: boolean; // Track if a substitute teacher is covering this slot
  roomId?: string; // Optional venue ID
  lessonNote?: string;
  lessonLink?: string;
  _realClassId?: string;
  _displayClass?: string;
  _displaySubject?: string;
  _clashTypes?: PersonalSlotClashKind[];
  _clashMessages?: string[];
  _interclashClasses?: PersonalSlotOccurrence[];
  _isUnbound?: boolean;
  classId?: string;
  isJamb?: boolean;
  isJambShared?: boolean;
  jambAssignmentId?: string;
  jambSubjectId?: string;
  isViewOnly?: boolean;
  sharedClassIds?: string[];
  sharedClassNames?: string[];
  jambDurationMinutes?: number;
  jambTimeLabel?: string;
}

export interface TeacherAbsence {
  id: string;
  teacherId: string;
  teacherName: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: number;
  substitutesAssigned?: Record<string, string>; // "day-period-classId" -> substituteTeacherId
}

export interface AuditLogEntry {
  id: string;
  timestamp: number;
  actorName: string;
  actorRole: 'ADMIN' | 'TEACHER';
  action: string;
  details: string;
}

export type TimetableGrid = Record<string, Record<number, Record<number, TimetableCell | null>>>;

export interface TimetableMetadata {
  revisionId: number;
  publishedAt: number;
  publishedBy: string;
  status: 'PUBLISHED' | 'DRAFT';
  term?: string;
  session?: string;
  checksum?: string;
}

export interface LogEntry {
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  timestamp: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  content: string;
  timestamp: number;
  isFlagged: boolean;
  groupId?: string; // If group chat
  recipientId?: string; // If DM
  handled?: boolean;
}

export interface SwapRequest {
  id: string;
  teacherId: string;
  teacherName: string;
  type: 'SWAP' | 'OFF_DAY' | 'AUTOMATED_SWAP';
  details: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  timestamp: number;
  // For Automated Swaps
  requestData?: {
      targetClassId: string;
      targetDay: number;
      targetPeriod: number;
      targetSubjectId: string;
      targetTeacherId: string; // The teacher receiving the request
      
      offerClassId: string;
      offerDay: number;
      offerPeriod: number;
      offerSubjectId: string;
  };
}

export interface AppNotification {
  id: string;
  recipientId: string;
  title: string;
  message: string;
  details?: string;
  isRead: boolean;
  timestamp: number;
  type: 'INFO' | 'ALERT' | 'SUCCESS';
  category?: 'SYSTEM' | 'REQUEST' | 'CHAT' | 'TIMETABLE';
}

export interface Conflict {
  id: string;
  type: 'CRITICAL' | 'WARNING' | 'INFO';
  category: 'INTER_CLASH' | 'EXTRA_CLASH' | 'ROOM_CLASH' | 'FATIGUE' | 'UTILIZATION' | 'BALANCE' | 'QUALITY' | 'GAP';
  message: string;
  teacherId?: string;
  classId?: string;
  subjectId?: string;
  day?: number;
  period?: number;
  roomId?: string;
}

// --- APPLICATION UPDATE, VERSIONING & PERMANENT DATA PRESERVATION TYPES ---

export type ReleaseChannel = 'Stable' | 'Beta' | 'Hotfix';

export type ReleaseStatus =
  | 'DRAFT'
  | 'TESTING'
  | 'STAGED'
  | 'PUBLISHED'
  | 'WITHDRAWN'
  | 'ROLLED_BACK';

export interface ReleaseCompatibilityInfo {
  minClientVersion: string;
  minSchemaVersion: number;
  targetSchemaVersion: number;
  targetMigrationVersion: number;
  backwardCompatible: boolean;
  upgradeNotes?: string;
}

export interface ReleaseRecord {
  id: string;
  version: string;
  versionName: string;
  buildNumber: number;
  releaseDate: string | null;
  releaseDateLabel?: string;
  channel: ReleaseChannel;
  status: ReleaseStatus;
  description: string;
  newFeatures: string[];
  improvements: string[];
  bugFixes: string[];
  securityUpdates: string[];
  performanceImprovements: string[];
  knownIssues: string[];
  whyNecessary: string;
  whatChangedSummary: string;
  whatRemainedUnchanged: string[];
  userActionRequired: boolean;
  userActionInstructions?: string;
  existingDataAffected: boolean;
  dataImpactNote: string;
  compatibility: ReleaseCompatibilityInfo;
  migrationIds: string[];
  isHistoricalIncomplete?: boolean;
  createdAt: number;
  updatedAt: number;
  publishedAt?: number;
  publishedBy?: string;
  withdrawnAt?: number;
  rollbackReason?: string;
  preUpdateBackupId?: string;
}

export interface ReleaseAcknowledgement {
  id: string;
  releaseId: string;
  version: string;
  userId: string;
  userRole: 'ADMIN' | 'TEACHER';
  userName?: string;
  acknowledgedAt: number;
  action: 'DISMISSED' | 'EXPLORED';
}

export interface SchemaState {
  appVersion: string;
  schemaVersion: number;
  migrationVersion: number;
  lastMigratedAt: number;
  lastUpdatedBy: string;
  lastBackupId?: string;
  lastIntegrityCheckAt?: number;
  appliedMigrations: string[];
}

export interface MigrationHistoryEntry {
  id: string;
  migrationId: string;
  version: number;
  name: string;
  description: string;
  status: 'APPLIED' | 'SKIPPED_DUPLICATE' | 'FAILED' | 'ROLLED_BACK';
  startedAt: number;
  completedAt: number;
  preBackupId?: string;
  affectedCollections: string[];
  recordsExamined: number;
  recordsMigrated: number;
  error?: string;
}

export interface BackupMetadata {
  backupId: string;
  createdAt: number;
  createdBy: string;
  reason: 'PRE_UPDATE' | 'PRE_MIGRATION' | 'PRE_RESTORE' | 'MANUAL' | 'SAFETY_CHECKPOINT';
  appVersion: string;
  schemaVersion: number;
  migrationVersion: number;
  checksumSha256: string;
  verified: boolean;
  verifiedAt?: number;
  totalBytes: number;
  chunkCount: number;
  encrypted: boolean;
  collections: Record<string, number>;
  includesVault: boolean;
  releaseId?: string;
  note?: string;
}

export interface RecoveryLogEntry {
  id: string;
  timestamp: number;
  actor: string;
  action: 'CREATE_BACKUP' | 'VERIFY_BACKUP' | 'RESTORE_BACKUP' | 'MIGRATE' | 'ROLLBACK_MIGRATION' | 'REPAIR_INTEGRITY' | 'PUBLISH_RELEASE' | 'WITHDRAW_RELEASE';
  backupId?: string;
  preActionBackupId?: string;
  releaseId?: string;
  targetVersion?: string;
  status: 'SUCCESS' | 'FAILED';
  details: string;
}

export interface IntegrityIssue {
  id: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  category: 'SCHEMA' | 'MISSING_RECORDS' | 'BROKEN_REFERENCE' | 'DUPLICATE' | 'STREAM_MISMATCH' | 'MIGRATION' | 'SYNC' | 'TIMETABLE' | 'FACULTY';
  collection: string;
  message: string;
  affectedCount: number;
  affectedIds?: string[];
  recoverable: boolean;
  recommendedAction: string;
}

export interface IntegrityReport {
  id: string;
  checkedAt: number;
  checkedBy: string;
  status: 'HEALTHY' | 'ATTENTION' | 'CRITICAL';
  appVersion: string;
  schemaVersion: number;
  migrationVersion: number;
  lastBackupAt?: number;
  lastBackupVerified?: boolean;
  recordCounts: Record<string, number>;
  timetableIntegrity: {
    hasPublished: boolean;
    revisionId: number;
    hasDraft: boolean;
    historyCount: number;
    scheduledSlots: number;
    clashCount: number;
  };
  issues: IntegrityIssue[];
  recentSyncErrorCount: number;
}

// --- JAMB TIMETABLE INTEGRATION (Additive Layer) ---

export interface JambConfig {
  enabled: boolean;
  days: number[]; // 0-indexed days (0 = Monday, ..., 4 = Friday)
  periods: number[]; // 0-indexed periods (0 = P1, ...)
  startTime?: string; // Optional custom start time override (HH:mm)
  periodDuration?: number; // Optional custom duration override in minutes
  allowNonAssociatedTeacherView?: boolean; // Explicit admin permission for teachers not linked to participating classes
  updatedAt?: number;
  updatedBy?: string;
}

export interface JambSubject {
  id: string;
  name: string;
  code?: string;
  isShared: boolean; // True = shared across multiple selected classes as a single lesson
  participatingClassIds: string[];
  assignedTeacherIds: string[]; // Unlimited teachers supported (no arbitrary cap)
  defaultPeriodsPerWeek?: number;
  color?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface JambAssignment {
  id: string;
  jambSubjectId: string;
  isShared: boolean;
  classIds: string[]; // Single authoritative list; shared = 1 record linked to all participating classes
  teacherIds: string[]; // Teachers specifically assigned to conduct this lesson (no arbitrary cap)
  day: number; // 0-indexed
  period: number; // 0-indexed
  durationMinutes?: number; // Optional per-lesson duration override
  startTimeLabel?: string; // Optional display start time override (e.g. "08:00")
  endTimeLabel?: string; // Optional display end time override (e.g. "09:20")
  roomId?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
}


