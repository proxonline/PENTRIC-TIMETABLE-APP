import {
  BackupMetadata,
  IntegrityReport,
  ReleaseAcknowledgement,
  ReleaseChannel,
  ReleaseRecord,
  ReleaseStatus,
} from '../types';

export const CURRENT_APP_VERSION = '3.3.0';
export const CURRENT_VERSION_NAME = 'Vanguard';
export const CURRENT_RELEASE_ID = 'PENTRIC-VGD-330';
export const CURRENT_BUILD_NUMBER = 330;
export const CURRENT_SCHEMA_VERSION = 4;
export const CURRENT_MIGRATION_VERSION = 4;
export const CURRENT_RELEASE_CHANNEL: ReleaseChannel = 'Stable';

export interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export function isValidSemVer(version: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(String(version || '').trim());
}

export function parseSemVer(version: string): ParsedSemVer {
  const clean = String(version || '').trim();
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(clean);
  if (!match) {
    return { major: 0, minor: 0, patch: 0, raw: clean };
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    raw: clean,
  };
}

export function compareSemVer(a: string, b: string): number {
  const pa = parseSemVer(a);
  const pb = parseSemVer(b);
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function formatReleaseDate(release: Pick<ReleaseRecord, 'releaseDate' | 'releaseDateLabel' | 'isHistoricalIncomplete'>): string {
  if (release.releaseDate) {
    const parsed = Date.parse(release.releaseDate);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
    return release.releaseDate;
  }
  if (release.releaseDateLabel) return release.releaseDateLabel;
  if (release.isHistoricalIncomplete) return 'Undocumented (Pre-tracking baseline)';
  return 'Unpublished';
}

export const LEGACY_BASELINE_RELEASE: ReleaseRecord = {
  id: 'PENTRIC-BASE-300',
  version: '3.0.0',
  versionName: 'Production Baseline',
  buildNumber: 300,
  releaseDate: null,
  releaseDateLabel: 'Undocumented (Recorded baseline before release tracking)',
  channel: 'Stable',
  status: 'PUBLISHED',
  description:
    'Earliest verifiable Pentric baseline documented in project documentation (README.md v3.0.0) prior to structured release tracking. Earlier incremental builds before release tracking were not logged individually and are marked incomplete.',
  newFeatures: [
    'Constraint-based timetable generation engine and manual studio editor',
    'Role-separated Administrator, Teacher, and Public Timetable portals',
    'Real-time Cloud Firestore and SSE state synchronization',
    'Dynamic bell schedule calculation, PDF/Excel/iCal exports, and teacher clash diagnostics',
  ],
  improvements: [],
  bugFixes: [],
  securityUpdates: [
    'Server-side bcrypt authentication, JWT sessions, AES-256-GCM credentials vault, and anti-imposter teacher approval',
  ],
  performanceImprovements: [],
  knownIssues: [
    'Pre-3.1.0 release timestamps and step-by-step historical changelogs were not formally recorded prior to introducing version tracking.',
  ],
  whyNecessary:
    'Documents the earliest verifiable production state of Pentric in the repository without inventing unrecorded release dates.',
  whatChangedSummary:
    'Baseline Pentric platform capabilities documented prior to Version Management activation.',
  whatRemainedUnchanged: [
    'Core scheduling engine and school operational data',
  ],
  userActionRequired: false,
  existingDataAffected: false,
  dataImpactNote: 'Baseline record — no existing school data altered.',
  compatibility: {
    minClientVersion: '3.0.0',
    minSchemaVersion: 1,
    targetSchemaVersion: 1,
    targetMigrationVersion: 1,
    backwardCompatible: true,
  },
  migrationIds: ['001_schema_tracking_baseline'],
  isHistoricalIncomplete: true,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
  publishedAt: 1700000000000,
  publishedBy: 'System Baseline',
};

export const SENTINEL_RELEASE: ReleaseRecord = {
  id: 'PENTRIC-SNT-310',
  version: '3.1.0',
  versionName: 'Sentinel',
  buildNumber: 310,
  releaseDate: '2026-12-13',
  channel: 'Stable',
  status: 'PUBLISHED',
  description:
    'Introduces Pentric permanent data preservation, schema versioning, sequential idempotent database migrations, verified encrypted backups, database integrity diagnostics, and per-user release announcements.',
  newFeatures: [
    'What\'s New update announcements with individual per-user acknowledgement across devices',
    'Complete honest Version History viewer with side-by-side release comparisons',
    'Permanent Data Preservation Engine with schema versioning and duplicate-safe sequential migrations',
    'Administrator Database Health & Integrity summary inside Settings & System',
    'Developer Release Manager, Backup & Recovery Console, and Integrity Audit tools',
  ],
  improvements: [
    'Strict separation between incomplete/network-error sync responses and intentional deletions so live records cannot be wiped transiently',
    'Explicit test-record metadata checks so legitimate faculty accounts are never misclassified during hygiene scans',
    'Protected pre-restore backup checkpointing before applying manual or update-driven restorations',
  ],
  bugFixes: [
    'Prevented silent read-time overwriting of custom curriculum periods and school configuration defaults',
    'Ensured startup credential migrations synchronize safely when changes occur',
    'Hardened developer endpoints to accept signed developer sessions and headers without exposing passcodes in URL query strings',
  ],
  securityUpdates: [
    'AES-256-GCM server-side encryption and SHA-256 verification for stored backups and recovery checkpoints',
    'Strict RBAC enforcement blocking Teachers and standard Admins from developer release, migration, and backup operations',
  ],
  performanceImprovements: [
    'Chunked Firestore backup serialization keeping every stored document safely under Firestore size limits',
  ],
  knownIssues: [],
  whyNecessary:
    'Protects multi-year school records, faculty credentials, published timetables, drafts, and settings across future Pentric software updates without accidental resets or overwrites.',
  whatChangedSummary:
    'Added update lifecycle governance, permanent data preservation, verified encrypted backups, integrity monitoring, and release history tracking.',
  whatRemainedUnchanged: [
    'Your existing school configuration, bell schedule, subjects, classes, and teacher accounts remain untouched',
    'Your published timetable, unpublished drafts, and revision history remain intact',
    'Core timetable generation logic, authentication flow, and Pentric branding are unchanged',
  ],
  userActionRequired: false,
  existingDataAffected: false,
  dataImpactNote:
    'Zero existing records were deleted, reset, or overwritten. Schema tracking metadata was added safely alongside existing collections.',
  compatibility: {
    minClientVersion: '3.0.0',
    minSchemaVersion: 1,
    targetSchemaVersion: 2,
    targetMigrationVersion: 2,
    backwardCompatible: true,
    upgradeNotes: 'Forward-compatible additive upgrade; existing school records and timetables operate seamlessly.',
  },
  migrationIds: ['001_schema_tracking_baseline', '002_preserve_settings_and_test_metadata'],
  isHistoricalIncomplete: false,
  createdAt: Date.UTC(2026, 11, 13, 8, 0, 0),
  updatedAt: Date.UTC(2026, 11, 13, 9, 0, 0),
  publishedAt: Date.UTC(2026, 11, 13, 9, 0, 0),
  publishedBy: 'PBFA Innovations Engineering',
};

export const HARMONY_RELEASE: ReleaseRecord = {
  id: 'PENTRIC-HRM-320',
  version: '3.2.0',
  versionName: 'Harmony',
  buildNumber: 320,
  releaseDate: '2026-12-18',
  channel: 'Stable',
  status: 'PUBLISHED',
  description:
    'Guarantees permanent curriculum customizations across server restarts and adds Dual-Teacher co-teaching support for IRS / CRS and Agric / FM so two teachers can jointly handle the same class slot.',
  newFeatures: [
    'Dual-Teacher IRS / CRS & Agric / FM Support: up to 2 teachers can select IRS / CRS or Agric / FM (Further Maths / Agric) for the same class and co-teach simultaneously without triggering false Extraclash blocks',
    'Co-Teacher Slot Editor & Manual Studio Controls: Administrators can assign both co-teachers directly in Edit Slot and Manual Timetable Builder',
    'Live Per-Class Co-Teaching Availability Badges: Teachers selecting subjects clearly see open co-teaching spots (e.g. 1/2 open) vs. filled slots for IRS / CRS and Agric / FM',
  ],
  improvements: [
    'Non-destructive startup hydration with automatic background retry prevents cold-start server boots from ever falling back to factory default subject lists',
    'Sanitized clean IDs for newly added custom subjects (such as IRS / CRS, Agric / FM, PVS, BST, and JAMB electives) alongside auto-enabled co-teaching metadata',
    'Interclash protection remains strictly enforced for every primary and co-teacher across all classes and periods',
  ],
  bugFixes: [
    'Fixed deleted default subjects (such as Yoruba) silently reappearing after server restarts or cloud sync cycles',
    'Fixed custom admin-added subjects (such as PVS, IRS / CRS, and electives) disappearing or reverting back to initial curriculum lists during cold-start hydration timeouts',
    'Fixed teacher per-class subject picker checks so teachers assigned specifically per class are accurately recognized across portals and conflict checks',
  ],
  securityUpdates: [
    'Strict read-only empty/unhydrated server state guard ensuring factory seed arrays never overwrite existing Firestore school collections',
  ],
  performanceImprovements: [
    'Exponential-backoff non-destructive background hydration recovery after transient startup latency without blocking server readiness',
  ],
  knownIssues: [],
  whyNecessary:
    'Eliminates recurring curriculum loss across restarts and enables accurate joint IRS / CRS and Agric / FM scheduling where two teachers teach parallel groups in one class period.',
  whatChangedSummary:
    'Hardened subject persistence against startup reversion and enabled 2-teacher IRS / CRS and Agric / FM co-teaching across Teacher, Admin, Manual Studio, and Clash Detection.',
  whatRemainedUnchanged: [
    'Your live published timetable, unpublished drafts, and existing class allocations remain untouched',
    'Standard single-teacher subjects continue to enforce strict 1-teacher Extraclash prevention',
    'All teacher accounts, admin credentials, bell timings, and historical backups remain intact',
  ],
  userActionRequired: false,
  existingDataAffected: false,
  dataImpactNote:
    'Zero existing subjects, teachers, or timetables were overwritten or deleted. Only co-teaching capability metadata is enabled additively for IRS / CRS and Agric / FM subjects.',
  compatibility: {
    minClientVersion: '3.0.0',
    minSchemaVersion: 1,
    targetSchemaVersion: 3,
    targetMigrationVersion: 3,
    backwardCompatible: true,
    upgradeNotes: 'Additive non-destructive update; preserves every customized or deleted subject and live timetable.',
  },
  migrationIds: [
    '001_schema_tracking_baseline',
    '002_preserve_settings_and_test_metadata',
    '003_curriculum_preservation_and_coteach',
  ],
  isHistoricalIncomplete: false,
  createdAt: Date.UTC(2026, 11, 18, 8, 0, 0),
  updatedAt: Date.UTC(2026, 11, 18, 9, 0, 0),
  publishedAt: Date.UTC(2026, 11, 18, 9, 0, 0),
  publishedBy: 'PBFA Innovations Engineering',
};

export const VANGUARD_RELEASE: ReleaseRecord = {
  id: CURRENT_RELEASE_ID,
  version: CURRENT_APP_VERSION,
  versionName: CURRENT_VERSION_NAME,
  buildNumber: CURRENT_BUILD_NUMBER,
  releaseDate: '2026-12-19',
  channel: CURRENT_RELEASE_CHANNEL,
  status: 'PUBLISHED',
  description:
    'Brings full JAMB timetable management inside Pentric, lets teachers pick their own JAMB subjects during setup and editing, simplifies the JAMB planner into 3 clear steps, and fixes admin teacher password resets.',
  newFeatures: [
    'JAMB Timetable Management: Create, edit, and delete JAMB subjects and lessons with full admin control over days, periods, times, and participating classes (editable default: Period 1 & Period 2, Monday–Friday)',
    'Teacher JAMB Subject Selection: Teachers can now pick optional JAMB subjects right alongside their regular subjects during first-time setup and anytime in Edit Subjects & Classes — with no artificial teacher cap',
    'Combined & Single-Class JAMB Lessons: Schedule one shared lesson across multiple classes (like SS3 Science + SS3 BC) so it appears everywhere consistently as a single record, or keep a lesson tied to one class only',
    'Simultaneous Parallel JAMB Lessons: Multiple teachers can teach different JAMB lessons at the same period while real double-booking clash protection stays active',
    'Info-Only JAMB Visibility for Teachers: Teachers linked to participating classes can see scheduled JAMB sessions for awareness without inflating their teaching workload',
    'Reset Teacher Password Tool: Admins can now reset any teacher password directly from the Teacher Profile modal or via Add/Edit Teacher',
  ],
  improvements: [
    'Easy 3-step JAMB setup layout (Days & Times, JAMB Subjects, Weekly Timetable) with quick Grid & List views and plain-English labels',
    'Quick one-tap delete buttons on JAMB timetable grid cards, list rows, and inside the Edit JAMB Lesson window',
    'Clicking a JAMB period on the main Admin timetable now opens the JAMB planner directly for fast editing',
    'Dual-teacher support remains enabled for both IRS / CRS and Agric / FM',
  ],
  bugFixes: [
    'Fixed scheduled JAMB subjects and lessons failing to delete — linked lessons are now removed together safely in one server action',
    'Fixed admin password edits silently failing to save when updating a teacher account',
    'Fixed JAMB setup starting with blank default periods by pre-filling editable Period 1 & Period 2 defaults across Monday–Friday',
    'Fixed password hash values appearing inside edit modals and stopped false clash alerts when teachers are not yet assigned',
  ],
  securityUpdates: [
    'New dedicated authenticated route for teacher JAMB subject selection — teachers can only update their own selections and cannot modify school JAMB rules or schedules',
    'Teacher password resets now always use server-side bcrypt hashing, encrypted vault sync, and current-password checks for teacher self-changes',
  ],
  performanceImprovements: [
    'Server-side role filtering keeps JAMB schedules synced across devices without exposing unrelated assignments to non-associated teachers',
  ],
  knownIssues: [],
  whyNecessary:
    'Unifies JAMB lesson planning with the regular school timetable, lets faculty indicate the JAMB subjects they teach directly, and ensures reliable admin password recovery.',
  whatChangedSummary:
    'Added editable JAMB timetable management with teacher JAMB subject selection, easier deletion controls, and working admin teacher password resets.',
  whatRemainedUnchanged: [
    'Your existing regular timetable generator, published timetable, drafts, and bell timings remain untouched',
    'All existing classes, subjects, teacher accounts, and backups are preserved safely',
    'Regular clash detection and dual-teacher rules for IRS / CRS and Agric / FM continue to work identically',
  ],
  userActionRequired: false,
  existingDataAffected: false,
  dataImpactNote:
    'Zero existing school records, timetables, or accounts were deleted or overwritten. JAMB containers are added safely alongside existing collections.',
  compatibility: {
    minClientVersion: '3.0.0',
    minSchemaVersion: 1,
    targetSchemaVersion: CURRENT_SCHEMA_VERSION,
    targetMigrationVersion: CURRENT_MIGRATION_VERSION,
    backwardCompatible: true,
    upgradeNotes: 'Additive non-destructive update; JAMB scheduling stays optional until enabled by an administrator.',
  },
  migrationIds: [
    '001_schema_tracking_baseline',
    '002_preserve_settings_and_test_metadata',
    '003_curriculum_preservation_and_coteach',
    '004_jamb_timetable_support',
  ],
  isHistoricalIncomplete: false,
  createdAt: Date.UTC(2026, 11, 19, 10, 0, 0),
  updatedAt: Date.UTC(2026, 11, 19, 11, 0, 0),
  publishedAt: Date.UTC(2026, 11, 19, 11, 0, 0),
  publishedBy: 'PBFA Innovations Engineering',
};

export const LATEST_RELEASE: ReleaseRecord = VANGUARD_RELEASE;

export const DEFAULT_RELEASE_MANIFEST: ReleaseRecord[] = [
  LEGACY_BASELINE_RELEASE,
  SENTINEL_RELEASE,
  HARMONY_RELEASE,
  VANGUARD_RELEASE,
];

export function sortReleasesDescending(releases: ReleaseRecord[]): ReleaseRecord[] {
  return [...releases].sort((a, b) => {
    const verCmp = compareSemVer(b.version, a.version);
    if (verCmp !== 0) return verCmp;
    return (b.buildNumber || 0) - (a.buildNumber || 0);
  });
}

export function getPublishedReleases(releases: ReleaseRecord[]): ReleaseRecord[] {
  return sortReleasesDescending(releases).filter((r) => r.status === 'PUBLISHED');
}

export function getLatestPublishedRelease(releases: ReleaseRecord[]): ReleaseRecord | null {
  const published = getPublishedReleases(releases);
  return published[0] || null;
}

export function getPendingWhatsNewReleases(
  releases: ReleaseRecord[],
  userId: string | undefined,
  acknowledgements: ReleaseAcknowledgement[]
): ReleaseRecord[] {
  if (!userId) return [];
  const ackedReleaseIds = new Set(
    acknowledgements
      .filter((a) => a && a.userId === userId)
      .map((a) => a.releaseId)
  );
  return getPublishedReleases(releases).filter(
    (r) => !r.isHistoricalIncomplete && !ackedReleaseIds.has(r.id)
  );
}

export interface ReleaseComparisonResult {
  fromRelease: ReleaseRecord;
  toRelease: ReleaseRecord;
  versionDirection: 'UPGRADE' | 'SAME' | 'DOWNGRADE';
  buildDelta: number;
  schemaVersionDelta: number;
  migrationVersionDelta: number;
  backwardCompatible: boolean;
  intermediateReleases: ReleaseRecord[];
  combinedNewFeatures: string[];
  combinedImprovements: string[];
  combinedBugFixes: string[];
  combinedSecurityUpdates: string[];
  combinedPerformanceImprovements: string[];
  requiredMigrations: string[];
  dataImpactNotes: string[];
}

export function compareReleases(
  fromRelease: ReleaseRecord,
  toRelease: ReleaseRecord,
  allReleases: ReleaseRecord[] = []
): ReleaseComparisonResult {
  const cmp = compareSemVer(toRelease.version, fromRelease.version);
  const versionDirection = cmp > 0 ? 'UPGRADE' : cmp < 0 ? 'DOWNGRADE' : 'SAME';

  const pool = sortReleasesDescending(
    allReleases.length > 0 ? allReleases : [fromRelease, toRelease]
  ).reverse();

  const between = pool.filter((r) => {
    if (versionDirection === 'UPGRADE') {
      return (
        compareSemVer(r.version, fromRelease.version) > 0 &&
        compareSemVer(r.version, toRelease.version) <= 0
      );
    }
    return r.id === toRelease.id;
  });

  const scope = between.length > 0 ? between : [toRelease];
  const dedupe = (items: string[]) => Array.from(new Set(items.filter(Boolean)));

  return {
    fromRelease,
    toRelease,
    versionDirection,
    buildDelta: (toRelease.buildNumber || 0) - (fromRelease.buildNumber || 0),
    schemaVersionDelta:
      (toRelease.compatibility?.targetSchemaVersion || 1) -
      (fromRelease.compatibility?.targetSchemaVersion || 1),
    migrationVersionDelta:
      (toRelease.compatibility?.targetMigrationVersion || 1) -
      (fromRelease.compatibility?.targetMigrationVersion || 1),
    backwardCompatible: scope.every((r) => r.compatibility?.backwardCompatible !== false),
    intermediateReleases: scope,
    combinedNewFeatures: dedupe(scope.flatMap((r) => r.newFeatures || [])),
    combinedImprovements: dedupe(scope.flatMap((r) => r.improvements || [])),
    combinedBugFixes: dedupe(scope.flatMap((r) => r.bugFixes || [])),
    combinedSecurityUpdates: dedupe(scope.flatMap((r) => r.securityUpdates || [])),
    combinedPerformanceImprovements: dedupe(
      scope.flatMap((r) => r.performanceImprovements || [])
    ),
    requiredMigrations: dedupe(scope.flatMap((r) => r.migrationIds || [])),
    dataImpactNotes: dedupe(scope.map((r) => r.dataImpactNote)),
  };
}

export interface ReleaseValidationResult {
  ready: boolean;
  errors: string[];
  warnings: string[];
}

export function validateReleaseReadiness(
  release: Partial<ReleaseRecord>,
  existingReleases: ReleaseRecord[],
  integrityReport?: IntegrityReport | null,
  latestVerifiedBackup?: BackupMetadata | null
): ReleaseValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!release.id || !/^[A-Z0-9_-]{4,40}$/i.test(release.id)) {
    errors.push('Release ID must be 4–40 alphanumeric/dash/underscore characters.');
  }
  if (!release.version || !isValidSemVer(release.version)) {
    errors.push('Semantic version must follow MAJOR.MINOR.PATCH format (e.g. 3.2.0).');
  }
  if (!release.versionName || release.versionName.trim().length < 2) {
    errors.push('Version name/codename is required.');
  }
  if (typeof release.buildNumber !== 'number' || release.buildNumber < 1) {
    errors.push('Build number must be a positive integer.');
  }
  if (!release.description || release.description.trim().length < 10) {
    errors.push('Release description must clearly summarize the update.');
  }
  if (release.isHistoricalIncomplete) {
    errors.push('Historical incomplete baseline entries cannot be published as new announcements.');
  }

  const conflictingVersion = existingReleases.find(
    (r) => r.id !== release.id && r.version === release.version && r.status === 'PUBLISHED'
  );
  if (conflictingVersion) {
    errors.push(`Version ${release.version} is already published under release ${conflictingVersion.id}.`);
  }

  const hasAnyChangelogItem =
    (release.newFeatures?.length || 0) +
      (release.improvements?.length || 0) +
      (release.bugFixes?.length || 0) +
      (release.securityUpdates?.length || 0) +
      (release.performanceImprovements?.length || 0) >
    0;

  if (!hasAnyChangelogItem) {
    errors.push('At least one changelog item (feature, improvement, fix, or security update) is required.');
  }

  if (integrityReport && integrityReport.status === 'CRITICAL') {
    errors.push('Database integrity status is CRITICAL. Resolve critical integrity alerts before publishing.');
  } else if (integrityReport && integrityReport.status === 'ATTENTION') {
    warnings.push('Database integrity check reported non-critical attention items.');
  }

  if (!latestVerifiedBackup || !latestVerifiedBackup.verified) {
    warnings.push('No recent verified backup checkpoint found; publishing will automatically create and verify a pre-update backup.');
  }

  return {
    ready: errors.length === 0,
    errors,
    warnings,
  };
}

export function isValidReleaseStatusTransition(from: ReleaseStatus, to: ReleaseStatus): boolean {
  if (from === to) return true;
  const allowed: Record<ReleaseStatus, ReleaseStatus[]> = {
    DRAFT: ['TESTING', 'STAGED', 'PUBLISHED', 'WITHDRAWN'],
    TESTING: ['DRAFT', 'STAGED', 'PUBLISHED', 'WITHDRAWN'],
    STAGED: ['DRAFT', 'TESTING', 'PUBLISHED', 'WITHDRAWN'],
    PUBLISHED: ['WITHDRAWN', 'ROLLED_BACK'],
    WITHDRAWN: ['DRAFT', 'TESTING', 'STAGED'],
    ROLLED_BACK: ['DRAFT'],
  };
  return (allowed[from] || []).includes(to);
}
