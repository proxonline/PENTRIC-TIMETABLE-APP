import {
  BackupMetadata,
  IntegrityReport,
  ReleaseAcknowledgement,
  ReleaseChannel,
  ReleaseRecord,
  ReleaseStatus,
} from '../types';

export const CURRENT_APP_VERSION = '3.1.0';
export const CURRENT_VERSION_NAME = 'Sentinel';
export const CURRENT_RELEASE_ID = 'PENTRIC-SNT-310';
export const CURRENT_BUILD_NUMBER = 310;
export const CURRENT_SCHEMA_VERSION = 2;
export const CURRENT_MIGRATION_VERSION = 2;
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
  id: CURRENT_RELEASE_ID,
  version: CURRENT_APP_VERSION,
  versionName: CURRENT_VERSION_NAME,
  buildNumber: CURRENT_BUILD_NUMBER,
  releaseDate: '2026-12-13',
  channel: CURRENT_RELEASE_CHANNEL,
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
    targetSchemaVersion: CURRENT_SCHEMA_VERSION,
    targetMigrationVersion: CURRENT_MIGRATION_VERSION,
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

export const DEFAULT_RELEASE_MANIFEST: ReleaseRecord[] = [
  LEGACY_BASELINE_RELEASE,
  SENTINEL_RELEASE,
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
