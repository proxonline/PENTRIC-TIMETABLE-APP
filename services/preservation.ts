import crypto from 'crypto';
import {
  BackupMetadata,
  IntegrityIssue,
  IntegrityReport,
  MigrationHistoryEntry,
  RecoveryLogEntry,
  ReleaseRecord,
  SchemaState,
} from '../types';
import { ALL_CLASSES, ALL_SUBJECTS } from '../constants';
import { findTimetableClashes } from './clashDetection';
import { isDualTeacherReligiousSubject } from './curriculum_eligibility';
import {
  CURRENT_APP_VERSION,
  CURRENT_MIGRATION_VERSION,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_RELEASE_MANIFEST,
} from './versioning';

export const BACKUP_PROTECTED_KEYS = [
  'ota_schools_v1',
  'ota_admins',
  'ota_teachers_v3',
  'ota_classes',
  'ota_subjects_v2',
  'ota_rooms',
  'ota_settings_v3',
  'ota_timetable_v2',
  'ota_timetable_draft_v1',
  'ota_timetable_metadata_v1',
  'ota_history_v2',
  'ota_requests_v2',
  'ota_absences_v1',
  'ota_notifications_v2',
  'ota_audit_logs_v1',
  'ota_chat_messages',
  'ota_exams',
  'ota_theme',
  'ota_schema_state_v1',
  'ota_migration_history_v1',
  'ota_releases_v1',
  'ota_release_acks_v1',
  'ota_jamb_config_v1',
  'ota_jamb_subjects_v1',
  'ota_jamb_assignments_v1',
] as const;

export const MAX_BACKUP_CHUNK_CHARS = 480_000;
export const DEFAULT_BACKUP_RETENTION_LIMIT = 15;

export function deepClone<T>(val: T): T {
  if (val === undefined || val === null) return val;
  return JSON.parse(JSON.stringify(val));
}

function canonicalizeForHash(value: any): any {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, any> = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) {
        sorted[k] = canonicalizeForHash(value[k]);
      }
    }
    return sorted;
  }
  return value;
}

export function computeCanonicalChecksum(value: any): string {
  const canonicalJson = JSON.stringify(canonicalizeForHash(value));
  return crypto.createHash('sha256').update(canonicalJson, 'utf8').digest('hex');
}

export interface EncryptedBlob {
  encrypted: true;
  algorithm: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

export function encryptBackupPayload(data: any, keyBuffer: Buffer): EncryptedBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuffer, iv);
  const plaintext = JSON.stringify(data);
  let enc = cipher.update(plaintext, 'utf8', 'hex');
  enc += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return {
    encrypted: true,
    algorithm: 'aes-256-gcm',
    iv: iv.toString('hex'),
    tag,
    ciphertext: enc,
  };
}

export function decryptBackupPayload<T = any>(blob: EncryptedBlob, keyBuffer: Buffer): T | null {
  try {
    if (!blob || !blob.iv || !blob.tag || !blob.ciphertext) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      keyBuffer,
      Buffer.from(blob.iv, 'hex')
    );
    decipher.setAuthTag(Buffer.from(blob.tag, 'hex'));
    let dec = decipher.update(blob.ciphertext, 'hex', 'utf8');
    dec += decipher.final('utf8');
    return JSON.parse(dec) as T;
  } catch {
    return null;
  }
}

export interface BackupSnapshotPayload {
  backupId: string;
  createdAt: number;
  createdBy: string;
  reason: BackupMetadata['reason'];
  appVersion: string;
  schemaVersion: number;
  migrationVersion: number;
  keys: Record<string, any>;
  vaultSnapshot?: Record<string, any>;
  checksumSha256: string;
}

export interface BackupChunkDoc {
  backupId: string;
  chunkIndex: number;
  totalChunks: number;
  data: string;
}

export interface BuiltBackupPackage {
  metadata: BackupMetadata;
  chunks: BackupChunkDoc[];
  snapshot: BackupSnapshotPayload;
}

export function countCollectionRecords(keys: Record<string, any>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const k of BACKUP_PROTECTED_KEYS) {
    const val = keys?.[k];
    if (val === null || val === undefined) {
      counts[k] = 0;
    } else if (Array.isArray(val)) {
      counts[k] = val.length;
    } else if (typeof val === 'object') {
      if (k === 'ota_timetable_v2' || k === 'ota_timetable_draft_v1') {
        counts[k] = Object.keys(val).filter((cId) => cId !== '_revisionId').length;
      } else {
        counts[k] = Object.keys(val).length;
      }
    } else {
      counts[k] = 1;
    }
  }
  return counts;
}

export function createVerifiedBackupPackage(params: {
  keys: Record<string, any>;
  vault?: Record<string, any>;
  encryptionKey: Buffer;
  createdBy: string;
  reason: BackupMetadata['reason'];
  appVersion?: string;
  schemaState?: SchemaState;
  releaseId?: string;
  note?: string;
}): BuiltBackupPackage {
  const now = Date.now();
  const backupId = `bkp_${now}_${crypto.randomBytes(3).toString('hex')}`;

  const capturedKeys: Record<string, any> = {};
  for (const key of BACKUP_PROTECTED_KEYS) {
    if (params.keys[key] !== undefined) {
      capturedKeys[key] = deepClone(params.keys[key]);
    }
  }

  const vaultSnapshot = params.vault ? deepClone(params.vault) : undefined;
  const contentForHash = { keys: capturedKeys, vaultSnapshot: vaultSnapshot || {} };
  const checksumSha256 = computeCanonicalChecksum(contentForHash);
  const collections = countCollectionRecords(capturedKeys);

  const snapshot: BackupSnapshotPayload = {
    backupId,
    createdAt: now,
    createdBy: params.createdBy,
    reason: params.reason,
    appVersion: params.appVersion || params.schemaState?.appVersion || CURRENT_APP_VERSION,
    schemaVersion: params.schemaState?.schemaVersion || CURRENT_SCHEMA_VERSION,
    migrationVersion: params.schemaState?.migrationVersion || CURRENT_MIGRATION_VERSION,
    keys: capturedKeys,
    ...(vaultSnapshot ? { vaultSnapshot } : {}),
    checksumSha256,
  };

  const encryptedEnvelope = encryptBackupPayload(snapshot, params.encryptionKey);
  const serializedEnvelope = JSON.stringify(encryptedEnvelope);
  const totalBytes = Buffer.byteLength(serializedEnvelope, 'utf8');

  const chunkStrings: string[] = [];
  for (let i = 0; i < serializedEnvelope.length; i += MAX_BACKUP_CHUNK_CHARS) {
    chunkStrings.push(serializedEnvelope.slice(i, i + MAX_BACKUP_CHUNK_CHARS));
  }
  if (chunkStrings.length === 0) chunkStrings.push('');

  const chunks: BackupChunkDoc[] = chunkStrings.map((data, idx) => ({
    backupId,
    chunkIndex: idx,
    totalChunks: chunkStrings.length,
    data,
  }));

  const metadata: BackupMetadata = {
    backupId,
    createdAt: now,
    createdBy: params.createdBy,
    reason: params.reason,
    appVersion: snapshot.appVersion,
    schemaVersion: snapshot.schemaVersion,
    migrationVersion: snapshot.migrationVersion,
    checksumSha256,
    verified: false,
    totalBytes,
    chunkCount: chunks.length,
    encrypted: true,
    collections,
    includesVault: Boolean(vaultSnapshot && Object.keys(vaultSnapshot).length > 0),
    ...(params.releaseId ? { releaseId: params.releaseId } : {}),
    ...(params.note ? { note: params.note } : {}),
  };

  // Immediately run independent reassembly & SHA-256 verification before marking verified
  const verification = verifyAndDecodeBackupPackage(metadata, chunks, params.encryptionKey);
  metadata.verified = verification.valid;
  if (verification.valid) {
    metadata.verifiedAt = Date.now();
  }

  return { metadata, chunks, snapshot };
}

export function verifyAndDecodeBackupPackage(
  metadata: BackupMetadata,
  chunks: BackupChunkDoc[],
  encryptionKey: Buffer
): { valid: boolean; snapshot?: BackupSnapshotPayload; errors: string[] } {
  const errors: string[] = [];
  if (!metadata || !metadata.backupId) {
    return { valid: false, errors: ['Backup metadata missing or malformed.'] };
  }
  if (!Array.isArray(chunks) || chunks.length !== metadata.chunkCount) {
    return {
      valid: false,
      errors: [`Expected ${metadata.chunkCount} backup chunk(s), found ${Array.isArray(chunks) ? chunks.length : 0}.`],
    };
  }

  const ordered = [...chunks].sort((a, b) => a.chunkIndex - b.chunkIndex);
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].chunkIndex !== i || ordered[i].backupId !== metadata.backupId) {
      errors.push(`Backup chunk sequence mismatch at index ${i}.`);
    }
  }
  if (errors.length > 0) return { valid: false, errors };

  const joined = ordered.map((c) => c.data).join('');
  let envelope: EncryptedBlob;
  try {
    envelope = JSON.parse(joined);
  } catch {
    return { valid: false, errors: ['Corrupted encrypted backup envelope JSON.'] };
  }

  const decoded = decryptBackupPayload<BackupSnapshotPayload>(envelope, encryptionKey);
  if (!decoded || typeof decoded !== 'object' || !decoded.keys) {
    return { valid: false, errors: ['Failed to decrypt backup payload or verify AES-GCM tag.'] };
  }

  const recomputedHash = computeCanonicalChecksum({
    keys: decoded.keys,
    vaultSnapshot: decoded.vaultSnapshot || {},
  });

  if (recomputedHash !== metadata.checksumSha256 || decoded.checksumSha256 !== metadata.checksumSha256) {
    return {
      valid: false,
      errors: ['SHA-256 integrity checksum verification failed; backup payload may be altered or truncated.'],
    };
  }

  const actualCounts = countCollectionRecords(decoded.keys);
  for (const [col, expectedCount] of Object.entries(metadata.collections || {})) {
    if ((actualCounts[col] || 0) !== expectedCount) {
      errors.push(`Record count mismatch in ${col}: expected ${expectedCount}, found ${actualCounts[col] || 0}.`);
    }
  }

  if (errors.length > 0) return { valid: false, errors };
  return { valid: true, snapshot: decoded, errors: [] };
}

export function validateRestorePayload(
  candidateKeys: Record<string, any>
): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!candidateKeys || typeof candidateKeys !== 'object' || Array.isArray(candidateKeys)) {
    return { valid: false, errors: ['Restore payload must be a structured object of store collections.'], warnings };
  }

  const admins = Array.isArray(candidateKeys['ota_admins'])
    ? candidateKeys['ota_admins']
    : candidateKeys['ota_admins'] && typeof candidateKeys['ota_admins'] === 'object'
      ? Object.values(candidateKeys['ota_admins'])
      : [];
  if (admins.length === 0) {
    errors.push('Restore blocked: payload must contain at least one administrator account (ota_admins).');
  }

  if (candidateKeys['ota_classes'] !== undefined) {
    const cls = Array.isArray(candidateKeys['ota_classes'])
      ? candidateKeys['ota_classes']
      : Object.values(candidateKeys['ota_classes'] || {});
    if (cls.length === 0) {
      warnings.push('Restored class list (ota_classes) is empty.');
    }
  }

  if (candidateKeys['ota_settings_v3'] !== undefined && typeof candidateKeys['ota_settings_v3'] !== 'object') {
    errors.push('Invalid ota_settings_v3 structure in restore payload.');
  }

  if (
    candidateKeys['ota_timetable_v2'] !== undefined &&
    candidateKeys['ota_timetable_v2'] !== null &&
    typeof candidateKeys['ota_timetable_v2'] !== 'object'
  ) {
    errors.push('Invalid ota_timetable_v2 structure in restore payload.');
  }

  return { valid: errors.length === 0, errors, warnings };
}

// --- EXPLICIT TEST-RECORD METADATA HYGIENE ---

const LEGACY_TEST_TEACHER_IDS = new Set([
  't_1793095260406_a8f1a4',
  't_1793633708715_af1a80',
]);

export function isMarkedTestRecord(record: any): boolean {
  if (!record || typeof record !== 'object') return false;
  if (record.isTestRecord === true || record.isSyntheticTest === true) return true;
  if (record.metadata && (record.metadata.isTestRecord === true || record.metadata.isSyntheticTest === true)) {
    return true;
  }
  const id = String(record.id || '').toLowerCase();
  if (id.startsWith('tch_demo_') || LEGACY_TEST_TEACHER_IDS.has(id)) return true;
  return false;
}

// --- SEQUENTIAL IDEMPOTENT MIGRATION ENGINE ---

export interface MigrationDefinition {
  migrationId: string;
  version: number;
  name: string;
  description: string;
  affectedCollections: string[];
  up: (keys: Record<string, any>) => {
    recordsExamined: number;
    recordsMigrated: number;
  };
}

export const MIGRATION_REGISTRY: MigrationDefinition[] = [
  {
    migrationId: '001_schema_tracking_baseline',
    version: 1,
    name: 'Initialize Schema & Release Tracking Baseline',
    description:
      'Establishes non-destructive schema state tracking and ensures existing collections carry safe container shapes without altering any saved school records.',
    affectedCollections: ['ota_schema_state_v1', 'ota_migration_history_v1', 'ota_timetable_metadata_v1'],
    up: (keys) => {
      let examined = 0;
      let migrated = 0;

      if (!Array.isArray(keys['ota_history_v2'])) {
        const existingHist = keys['ota_history_v2'] && typeof keys['ota_history_v2'] === 'object'
          ? Object.values(keys['ota_history_v2'])
          : [];
        if (keys['ota_history_v2'] !== undefined || existingHist.length > 0) {
          keys['ota_history_v2'] = existingHist;
          migrated++;
        }
      } else {
        examined += keys['ota_history_v2'].length;
      }

      if (!keys['ota_timetable_metadata_v1'] || typeof keys['ota_timetable_metadata_v1'] !== 'object') {
        const tt = keys['ota_timetable_v2'];
        const hasGrid = Boolean(tt && typeof tt === 'object' && Object.keys(tt).some((k) => k !== '_revisionId'));
        keys['ota_timetable_metadata_v1'] = hasGrid
          ? {
              revisionId: typeof tt._revisionId === 'number' ? tt._revisionId : 1,
              publishedAt: Date.now(),
              publishedBy: 'System',
              status: 'PUBLISHED',
            }
          : {
              revisionId: 0,
              publishedAt: 0,
              publishedBy: '',
              status: 'DRAFT',
            };
        migrated++;
      } else {
        examined++;
      }

      return { recordsExamined: examined, recordsMigrated: migrated };
    },
  },
  {
    migrationId: '002_preserve_settings_and_test_metadata',
    version: 2,
    name: 'Preserve Custom Settings & Initialize Release History Manifest',
    description:
      'Backfills only missing configuration keys on ota_settings_v3 while strictly preserving customized school values, and initializes honest verifiable Pentric release history.',
    affectedCollections: ['ota_settings_v3', 'ota_releases_v1', 'ota_release_acks_v1'],
    up: (keys) => {
      let examined = 0;
      let migrated = 0;

      const defaultSettings = {
        schoolName: 'OTA Total Academy',
        currentSession: '2024/2025',
        currentTerm: '1st Term',
        schoolStartTime: '08:05',
        periodDuration: 40,
        breakDurationShort: 15,
        breakDurationLong: 30,
        maxConsecutiveTeacherPeriods: 4,
        maxWeeklyPeriodsPerTeacher: 30,
        defaultDistributionMode: 'CORE_MORNING',
        defaultOptimizationGoal: 'BALANCED',
        respectTeacherPreferences: true,
        fridayRelaxation: true,
      };

      const existingSettings = keys['ota_settings_v3'];
      if (!existingSettings || typeof existingSettings !== 'object') {
        keys['ota_settings_v3'] = defaultSettings;
        migrated++;
      } else {
        examined++;
        let settingsChanged = false;
        for (const [k, v] of Object.entries(defaultSettings)) {
          if (existingSettings[k] === undefined) {
            existingSettings[k] = v;
            settingsChanged = true;
          }
        }
        if (settingsChanged) migrated++;
      }

      const existingReleases: ReleaseRecord[] = Array.isArray(keys['ota_releases_v1'])
        ? [...keys['ota_releases_v1']]
        : [];
      const existingIds = new Set(existingReleases.map((r) => r?.id).filter(Boolean));
      let releaseAdded = false;
      for (const baselineRelease of DEFAULT_RELEASE_MANIFEST) {
        examined++;
        if (!existingIds.has(baselineRelease.id)) {
          existingReleases.push(deepClone(baselineRelease));
          releaseAdded = true;
          migrated++;
        }
      }
      if (releaseAdded || !Array.isArray(keys['ota_releases_v1'])) {
        keys['ota_releases_v1'] = existingReleases;
      }

      if (!Array.isArray(keys['ota_release_acks_v1'])) {
        keys['ota_release_acks_v1'] = [];
        migrated++;
      }

      return { recordsExamined: examined, recordsMigrated: migrated };
    },
  },
  {
    migrationId: '003_curriculum_preservation_and_coteach',
    version: 3,
    name: 'Preserve Custom Curriculum & Enable Dual-Teacher IRS / CRS and Agric / FM Support',
    description:
      'Registers Pentric Harmony 3.2.0 release metadata and safely sets co-teaching flags on existing IRS / CRS and Agric / FM subjects without altering deleted subjects, custom subjects, or live timetables.',
    affectedCollections: ['ota_subjects_v2', 'ota_releases_v1'],
    up: (keys) => {
      let examined = 0;
      let migrated = 0;

      // 1. Additively append any new built-in releases (Harmony 3.2.0) to release history
      const existingReleases: ReleaseRecord[] = Array.isArray(keys['ota_releases_v1'])
        ? [...keys['ota_releases_v1']]
        : [];
      const existingReleaseIds = new Set(existingReleases.map((r) => r?.id).filter(Boolean));
      let releaseAdded = false;
      for (const baselineRelease of DEFAULT_RELEASE_MANIFEST) {
        examined++;
        if (!existingReleaseIds.has(baselineRelease.id)) {
          existingReleases.push(deepClone(baselineRelease));
          releaseAdded = true;
          migrated++;
        }
      }
      if (releaseAdded || !Array.isArray(keys['ota_releases_v1'])) {
        keys['ota_releases_v1'] = existingReleases;
      }

      // 2. Enable allowCoTeaching / maxTeachers = 2 ONLY on existing IRS / CRS and Agric / FM subjects; never add or delete subjects
      if (Array.isArray(keys['ota_subjects_v2'])) {
        for (const sub of keys['ota_subjects_v2']) {
          if (!sub || typeof sub !== 'object') continue;
          examined++;
          if (isDualTeacherReligiousSubject(sub)) {
            let subChanged = false;
            if (sub.allowCoTeaching !== true) {
              sub.allowCoTeaching = true;
              subChanged = true;
            }
            if (typeof sub.maxTeachers !== 'number' || sub.maxTeachers < 2) {
              sub.maxTeachers = 2;
              subChanged = true;
            }
            if (subChanged) migrated++;
          }
        }
      }

      return { recordsExamined: examined, recordsMigrated: migrated };
    },
  },
  {
    migrationId: '004_jamb_timetable_support',
    version: 4,
    name: 'Initialize Flexible JAMB Timetable Containers',
    description:
      'Additively initializes empty JAMB configuration, subject, and assignment containers when missing without altering existing school records, subjects, teachers, or live timetables.',
    affectedCollections: ['ota_jamb_config_v1', 'ota_jamb_subjects_v1', 'ota_jamb_assignments_v1'],
    up: (keys) => {
      let examined = 0;
      let migrated = 0;

      if (!keys['ota_jamb_config_v1'] || typeof keys['ota_jamb_config_v1'] !== 'object' || Array.isArray(keys['ota_jamb_config_v1'])) {
        keys['ota_jamb_config_v1'] = {
          enabled: false,
          days: [0, 1, 2, 3, 4],
          periods: [0, 1],
          allowNonAssociatedTeacherView: false,
        };
        migrated++;
      } else {
        examined++;
      }

      if (!Array.isArray(keys['ota_jamb_subjects_v1'])) {
        keys['ota_jamb_subjects_v1'] = [];
        migrated++;
      } else {
        examined += keys['ota_jamb_subjects_v1'].length;
      }

      if (!Array.isArray(keys['ota_jamb_assignments_v1'])) {
        keys['ota_jamb_assignments_v1'] = [];
        migrated++;
      } else {
        examined += keys['ota_jamb_assignments_v1'].length;
      }

      return { recordsExamined: examined, recordsMigrated: migrated };
    },
  },
];

export function createInitialSchemaState(): SchemaState {
  return {
    appVersion: CURRENT_APP_VERSION,
    schemaVersion: 0,
    migrationVersion: 0,
    lastMigratedAt: 0,
    lastUpdatedBy: 'System',
    appliedMigrations: [],
  };
}

export interface RunMigrationsResult {
  success: boolean;
  schemaState: SchemaState;
  executedEntries: MigrationHistoryEntry[];
  history: MigrationHistoryEntry[];
  rolledBack: boolean;
  error?: string;
}

export function runSequentialMigrations(params: {
  keys: Record<string, any>;
  actor: string;
  createPreMigrationBackup?: () => BackupMetadata | undefined;
  migrations?: MigrationDefinition[];
  targetVersion?: number;
}): RunMigrationsResult {
  const migrations = [...(params.migrations || MIGRATION_REGISTRY)].sort((a, b) => a.version - b.version);
  const currentSchema: SchemaState =
    params.keys['ota_schema_state_v1'] && typeof params.keys['ota_schema_state_v1'] === 'object'
      ? {
          ...createInitialSchemaState(),
          ...deepClone(params.keys['ota_schema_state_v1']),
          appliedMigrations: Array.isArray(params.keys['ota_schema_state_v1'].appliedMigrations)
            ? [...params.keys['ota_schema_state_v1'].appliedMigrations]
            : [],
        }
      : createInitialSchemaState();

  const history: MigrationHistoryEntry[] = Array.isArray(params.keys['ota_migration_history_v1'])
    ? deepClone(params.keys['ota_migration_history_v1'])
    : [];

  const appliedSet = new Set(currentSchema.appliedMigrations);
  const pending = migrations.filter((m) => {
    if (params.targetVersion !== undefined && m.version > params.targetVersion) return false;
    return !appliedSet.has(m.migrationId);
  });

  if (pending.length === 0) {
    currentSchema.appVersion = CURRENT_APP_VERSION;
    params.keys['ota_schema_state_v1'] = currentSchema;
    return {
      success: true,
      schemaState: currentSchema,
      executedEntries: [],
      history,
      rolledBack: false,
    };
  }

  let preBackupId: string | undefined;
  if (params.createPreMigrationBackup) {
    const bkp = params.createPreMigrationBackup();
    if (bkp) {
      preBackupId = bkp.backupId;
      currentSchema.lastBackupId = bkp.backupId;
    }
  }

  // Snapshot ALL existing keys prior to migration so failure never leaves partial/corrupted state
  const preSnapshot = deepClone(params.keys);
  const executedEntries: MigrationHistoryEntry[] = [];

  for (const mig of pending) {
    // Double duplicate-execution guard
    if (appliedSet.has(mig.migrationId)) {
      const skipEntry: MigrationHistoryEntry = {
        id: `mig_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        migrationId: mig.migrationId,
        version: mig.version,
        name: mig.name,
        description: mig.description,
        status: 'SKIPPED_DUPLICATE',
        startedAt: Date.now(),
        completedAt: Date.now(),
        preBackupId,
        affectedCollections: mig.affectedCollections,
        recordsExamined: 0,
        recordsMigrated: 0,
      };
      executedEntries.push(skipEntry);
      history.push(skipEntry);
      continue;
    }

    const startedAt = Date.now();
    try {
      const stats = mig.up(params.keys);
      const completedAt = Date.now();
      appliedSet.add(mig.migrationId);
      currentSchema.appliedMigrations = Array.from(appliedSet);
      currentSchema.schemaVersion = Math.max(currentSchema.schemaVersion, mig.version);
      currentSchema.migrationVersion = Math.max(currentSchema.migrationVersion, mig.version);
      currentSchema.lastMigratedAt = completedAt;
      currentSchema.lastUpdatedBy = params.actor;
      currentSchema.appVersion = CURRENT_APP_VERSION;

      const entry: MigrationHistoryEntry = {
        id: `mig_${completedAt}_${crypto.randomBytes(2).toString('hex')}`,
        migrationId: mig.migrationId,
        version: mig.version,
        name: mig.name,
        description: mig.description,
        status: 'APPLIED',
        startedAt,
        completedAt,
        preBackupId,
        affectedCollections: mig.affectedCollections,
        recordsExamined: stats.recordsExamined,
        recordsMigrated: stats.recordsMigrated,
      };
      executedEntries.push(entry);
      history.push(entry);
    } catch (err: any) {
      const failedAt = Date.now();
      const errMsg = err?.message || String(err);

      // Roll back entire keys map to pre-migration snapshot safely
      for (const k of Object.keys(params.keys)) {
        delete params.keys[k];
      }
      for (const [k, v] of Object.entries(preSnapshot)) {
        params.keys[k] = deepClone(v);
      }

      const failEntry: MigrationHistoryEntry = {
        id: `mig_${failedAt}_${crypto.randomBytes(2).toString('hex')}`,
        migrationId: mig.migrationId,
        version: mig.version,
        name: mig.name,
        description: mig.description,
        status: 'ROLLED_BACK',
        startedAt,
        completedAt: failedAt,
        preBackupId,
        affectedCollections: mig.affectedCollections,
        recordsExamined: 0,
        recordsMigrated: 0,
        error: errMsg,
      };
      const nextHistory = [
        ...(Array.isArray(params.keys['ota_migration_history_v1']) ? params.keys['ota_migration_history_v1'] : []),
        failEntry,
      ];
      params.keys['ota_migration_history_v1'] = nextHistory.slice(-100);
      return {
        success: false,
        schemaState: params.keys['ota_schema_state_v1'] || currentSchema,
        executedEntries: [failEntry],
        history: params.keys['ota_migration_history_v1'],
        rolledBack: true,
        error: errMsg,
      };
    }
  }

  params.keys['ota_schema_state_v1'] = currentSchema;
  params.keys['ota_migration_history_v1'] = history.slice(-100);

  return {
    success: true,
    schemaState: currentSchema,
    executedEntries,
    history: params.keys['ota_migration_history_v1'],
    rolledBack: false,
  };
}

// --- NON-DESTRUCTIVE DATABASE INTEGRITY MONITOR ---

function toList(raw: any): any[] {
  if (Array.isArray(raw)) return raw.filter((i) => i !== null && i !== undefined);
  if (raw && typeof raw === 'object') return Object.values(raw).filter((i) => i !== null && i !== undefined);
  return [];
}

export function runDatabaseIntegrityCheck(params: {
  keys: Record<string, any>;
  backups?: BackupMetadata[];
  recentSyncErrors?: Array<{ timestamp: number; operation: string; error: string }>;
  checkedBy?: string;
}): IntegrityReport {
  const { keys } = params;
  const issues: IntegrityIssue[] = [];

  const admins = toList(keys['ota_admins']);
  const teachers = toList(keys['ota_teachers_v3']);
  const classes = toList(keys['ota_classes']);
  const subjects = toList(keys['ota_subjects_v2']);
  const rooms = toList(keys['ota_rooms']);
  const schools = toList(keys['ota_schools_v1']);
  const history = toList(keys['ota_history_v2']);
  const settings = keys['ota_settings_v3'];
  const timetable = keys['ota_timetable_v2'];
  const draft = keys['ota_timetable_draft_v1'];
  const metadata = keys['ota_timetable_metadata_v1'];
  const schemaState: SchemaState = keys['ota_schema_state_v1'] || createInitialSchemaState();

  // 1. Required core records check
  if (admins.length === 0) {
    issues.push({
      id: 'missing_admins',
      severity: 'CRITICAL',
      category: 'MISSING_RECORDS',
      collection: 'ota_admins',
      message: 'No administrator accounts exist in ota_admins.',
      affectedCount: 1,
      recoverable: true,
      recommendedAction: 'Restore from a verified backup or re-verify administrator initialization.',
    });
  }
  if (schools.length === 0) {
    issues.push({
      id: 'missing_schools',
      severity: 'HIGH',
      category: 'MISSING_RECORDS',
      collection: 'ota_schools_v1',
      message: 'No registered schools present in ota_schools_v1.',
      affectedCount: 1,
      recoverable: true,
      recommendedAction: 'Restore school metadata from verified backup.',
    });
  }
  if (classes.length === 0) {
    issues.push({
      id: 'missing_classes',
      severity: 'HIGH',
      category: 'MISSING_RECORDS',
      collection: 'ota_classes',
      message: 'Class list (ota_classes) is empty.',
      affectedCount: 1,
      recoverable: true,
      recommendedAction: 'Restore classes from verified backup or school configuration.',
    });
  }
  if (subjects.length === 0) {
    issues.push({
      id: 'missing_subjects',
      severity: 'HIGH',
      category: 'MISSING_RECORDS',
      collection: 'ota_subjects_v2',
      message: 'Curriculum subjects list (ota_subjects_v2) is empty.',
      affectedCount: 1,
      recoverable: true,
      recommendedAction: 'Restore curriculum subjects from verified backup.',
    });
  }
  if (!settings || typeof settings !== 'object') {
    issues.push({
      id: 'missing_settings',
      severity: 'MEDIUM',
      category: 'MISSING_RECORDS',
      collection: 'ota_settings_v3',
      message: 'School settings record (ota_settings_v3) is missing.',
      affectedCount: 1,
      recoverable: true,
      recommendedAction: 'Run sequential migration or restore settings from backup.',
    });
  }

  // 2. Duplicate uniqueness checks (without mutating records)
  const checkDuplicates = (items: any[], keyFn: (x: any) => string, collection: string, label: string) => {
    const seen = new Map<string, number>();
    const dupKeys: string[] = [];
    for (const item of items) {
      const k = keyFn(item);
      if (!k) continue;
      const count = (seen.get(k) || 0) + 1;
      seen.set(k, count);
      if (count === 2) dupKeys.push(k);
    }
    if (dupKeys.length > 0) {
      issues.push({
        id: `dup_${collection}_${label}`,
        severity: 'HIGH',
        category: 'DUPLICATE',
        collection,
        message: `${dupKeys.length} duplicate ${label} detected in ${collection}: ${dupKeys.slice(0, 4).join(', ')}`,
        affectedCount: dupKeys.length,
        affectedIds: dupKeys,
        recoverable: false,
        recommendedAction: `Review and deduplicate conflicting ${label} records manually before next publish.`,
      });
    }
  };

  checkDuplicates(teachers, (t) => String(t?.id || ''), 'ota_teachers_v3', 'teacher ID(s)');
  checkDuplicates(teachers, (t) => String(t?.username || '').trim().toLowerCase(), 'ota_teachers_v3', 'teacher username(s)');
  checkDuplicates(admins, (a) => String(a?.username || '').trim().toLowerCase(), 'ota_admins', 'admin username(s)');
  checkDuplicates(classes, (c) => String(c?.id || ''), 'ota_classes', 'class ID(s)');
  checkDuplicates(subjects, (s) => String(s?.id || ''), 'ota_subjects_v2', 'subject ID(s)');

  // 3. Broken references & stream mismatches in timetables + teachers
  const teacherIds = new Set(teachers.map((t) => t?.id).filter(Boolean));
  const classIds = new Set(classes.map((c) => c?.id).filter(Boolean));
  const subjectIds = new Set(subjects.map((s) => s?.id).filter(Boolean));
  const roomIds = new Set(rooms.map((r) => r?.id).filter(Boolean));

  let brokenTeacherRefs = 0;
  let brokenSubjectRefs = 0;
  let brokenRoomRefs = 0;
  let streamMismatchSlots = 0;
  let scheduledSlots = 0;

  const inspectGrid = (targetGrid: any, gridName: string) => {
    if (!targetGrid || typeof targetGrid !== 'object') return;
    const unknownClasses: string[] = [];
    for (const classId of Object.keys(targetGrid)) {
      if (classId === '_revisionId') continue;
      if (classIds.size > 0 && !classIds.has(classId)) {
        unknownClasses.push(classId);
      }
      const days = targetGrid[classId];
      if (!days || typeof days !== 'object') continue;
      const isScienceA = /SS\d+A\d*/i.test(classId);

      for (const dKey of Object.keys(days)) {
        const periods = days[dKey];
        if (!periods || typeof periods !== 'object') continue;
        for (const pKey of Object.keys(periods)) {
          const cell = periods[pKey];
          if (!cell || !cell.subjectId || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;
          if (gridName === 'ota_timetable_v2') scheduledSlots++;

          if (subjectIds.size > 0 && !subjectIds.has(cell.subjectId)) {
            brokenSubjectRefs++;
          }
          if (cell.teacherId && cell.teacherId !== 'SYSTEM' && !teacherIds.has(cell.teacherId)) {
            brokenTeacherRefs++;
          }
          if (Array.isArray(cell.teacherIds)) {
            for (const tid of cell.teacherIds) {
              if (tid && tid !== 'SYSTEM' && !teacherIds.has(tid)) {
                brokenTeacherRefs++;
              }
            }
          }
          if (cell.roomId && roomIds.size > 0 && !roomIds.has(cell.roomId)) {
            brokenRoomRefs++;
          }
          if (isScienceA) {
            const sId = String(cell.subjectId || '').toLowerCase();
            if (
              sId === 'eco_sci' ||
              sId === 'yor_sci' ||
              sId.endsWith('_bc')
            ) {
              streamMismatchSlots++;
            }
          }
        }
      }
    }

    if (unknownClasses.length > 0) {
      issues.push({
        id: `unknown_classes_${gridName}`,
        severity: 'MEDIUM',
        category: 'BROKEN_REFERENCE',
        collection: gridName,
        message: `${unknownClasses.length} class key(s) in ${gridName} no longer match active ota_classes: ${unknownClasses.slice(0, 4).join(', ')}`,
        affectedCount: unknownClasses.length,
        affectedIds: unknownClasses,
        recoverable: false,
        recommendedAction: 'Review orphaned class entries or restore missing classes from backup.',
      });
    }
  };

  inspectGrid(timetable, 'ota_timetable_v2');
  inspectGrid(draft, 'ota_timetable_draft_v1');

  if (brokenTeacherRefs > 0) {
    issues.push({
      id: 'broken_teacher_refs',
      severity: 'MEDIUM',
      category: 'BROKEN_REFERENCE',
      collection: 'ota_timetable_v2',
      message: `${brokenTeacherRefs} timetable slot(s) reference missing or deleted teacher IDs.`,
      affectedCount: brokenTeacherRefs,
      recoverable: true,
      recommendedAction: 'Use Developer safe reference cleanup or reassign active teachers to unassigned slots.',
    });
  }
  if (brokenSubjectRefs > 0) {
    issues.push({
      id: 'broken_subject_refs',
      severity: 'MEDIUM',
      category: 'BROKEN_REFERENCE',
      collection: 'ota_timetable_v2',
      message: `${brokenSubjectRefs} timetable slot(s) reference subject IDs not present in ota_subjects_v2.`,
      affectedCount: brokenSubjectRefs,
      recoverable: false,
      recommendedAction: 'Verify curriculum subjects or restore deleted subject definitions.',
    });
  }
  if (brokenRoomRefs > 0) {
    issues.push({
      id: 'broken_room_refs',
      severity: 'LOW',
      category: 'BROKEN_REFERENCE',
      collection: 'ota_timetable_v2',
      message: `${brokenRoomRefs} timetable slot(s) reference venue/room IDs missing from ota_rooms.`,
      affectedCount: brokenRoomRefs,
      recoverable: true,
      recommendedAction: 'Reassign rooms or restore room entries.',
    });
  }
  if (streamMismatchSlots > 0) {
    issues.push({
      id: 'stream_mismatch_slots',
      severity: 'HIGH',
      category: 'STREAM_MISMATCH',
      collection: 'ota_timetable_v2',
      message: `${streamMismatchSlots} Senior Science slot(s) hold Commercial/BC stream subjects.`,
      affectedCount: streamMismatchSlots,
      recoverable: true,
      recommendedAction: 'Run Developer stream violation cleanup or adjust slots in Studio.',
    });
  }

  // 4. Timetable clash & metadata verification
  const hasPublished = Boolean(timetable && typeof timetable === 'object' && Object.keys(timetable).some((k) => k !== '_revisionId'));
  const hasDraft = Boolean(draft && typeof draft === 'object' && Object.keys(draft).some((k) => k !== '_revisionId'));
  let clashCount = 0;
  if (hasPublished) {
    const clashReport = findTimetableClashes(
      timetable,
      classes.length > 0 ? classes : ALL_CLASSES,
      teachers,
      subjects.length > 0 ? subjects : ALL_SUBJECTS
    );
    clashCount = clashReport.summaryMessages.length;
    if (clashReport.hasClashes) {
      issues.push({
        id: 'published_timetable_clashes',
        severity: 'HIGH',
        category: 'TIMETABLE',
        collection: 'ota_timetable_v2',
        message: `${clashCount} scheduling conflict(s) detected in published timetable (e.g., ${clashReport.summaryMessages[0]}).`,
        affectedCount: clashCount,
        recoverable: false,
        recommendedAction: 'Open Conflict Analytics or Studio to resolve clashing slots and re-publish.',
      });
    }
  }

  // 5. Pending migration / schema alignment check
  const appliedSet = new Set(schemaState.appliedMigrations || []);
  const unapplied = MIGRATION_REGISTRY.filter((m) => !appliedSet.has(m.migrationId));
  if (unapplied.length > 0) {
    issues.push({
      id: 'pending_migrations',
      severity: 'MEDIUM',
      category: 'MIGRATION',
      collection: 'ota_schema_state_v1',
      message: `${unapplied.length} sequential database migration(s) are pending: ${unapplied.map((m) => m.migrationId).join(', ')}.`,
      affectedCount: unapplied.length,
      affectedIds: unapplied.map((m) => m.migrationId),
      recoverable: true,
      recommendedAction: 'Run pending forward-compatible migrations from Developer Console.',
    });
  }

  // 6. Unexpected record drop vs latest verified backup
  const verifiedBackups = (params.backups || []).filter((b) => b.verified).sort((a, b) => b.createdAt - a.createdAt);
  const latestBackup = verifiedBackups[0];
  if (latestBackup && latestBackup.collections) {
    const prevTeachers = latestBackup.collections['ota_teachers_v3'] || 0;
    const prevClasses = latestBackup.collections['ota_classes'] || 0;
    if (prevTeachers >= 3 && teachers.length < Math.floor(prevTeachers * 0.5)) {
      issues.push({
        id: 'unexpected_teacher_drop',
        severity: 'CRITICAL',
        category: 'MISSING_RECORDS',
        collection: 'ota_teachers_v3',
        message: `Teacher count dropped unexpectedly from ${prevTeachers} (last verified backup) to ${teachers.length}.`,
        affectedCount: prevTeachers - teachers.length,
        recoverable: true,
        recommendedAction: 'Inspect audit/recovery logs and restore from the latest verified backup if deletion was unintentional.',
      });
    }
    if (prevClasses >= 5 && classes.length < Math.floor(prevClasses * 0.5)) {
      issues.push({
        id: 'unexpected_class_drop',
        severity: 'CRITICAL',
        category: 'MISSING_RECORDS',
        collection: 'ota_classes',
        message: `Class count dropped unexpectedly from ${prevClasses} (last verified backup) to ${classes.length}.`,
        affectedCount: prevClasses - classes.length,
        recoverable: true,
        recommendedAction: 'Verify whether class removal was intentional; restore from verified backup if unexpected.',
      });
    }
  }

  // 7. Pending faculty & explicit marked test records check
  const markedTestRecords = teachers.filter((t) => isMarkedTestRecord(t));
  if (markedTestRecords.length > 0) {
    issues.push({
      id: 'marked_test_faculty',
      severity: 'LOW',
      category: 'FACULTY',
      collection: 'ota_teachers_v3',
      message: `${markedTestRecords.length} record(s) carry explicit synthetic test metadata.`,
      affectedCount: markedTestRecords.length,
      affectedIds: markedTestRecords.map((t) => t.id),
      recoverable: true,
      recommendedAction: 'Review and clear explicitly tagged test records prior to school handover.',
    });
  }

  const recentSyncErrorCount = (params.recentSyncErrors || []).length;
  if (recentSyncErrorCount >= 5) {
    issues.push({
      id: 'elevated_sync_errors',
      severity: 'MEDIUM',
      category: 'SYNC',
      collection: 'ota_app_store',
      message: `${recentSyncErrorCount} synchronization warning/error event(s) logged recently.`,
      affectedCount: recentSyncErrorCount,
      recoverable: false,
      recommendedAction: 'Inspect Sync Diagnostics and verify Firestore connectivity.',
    });
  }

  const hasCritical = issues.some((i) => i.severity === 'CRITICAL');
  const hasHighOrMedium = issues.some((i) => i.severity === 'HIGH' || i.severity === 'MEDIUM');

  const revisionId =
    typeof metadata?.revisionId === 'number'
      ? metadata.revisionId
      : typeof timetable?._revisionId === 'number'
        ? timetable._revisionId
        : 0;

  return {
    id: `int_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    checkedAt: Date.now(),
    checkedBy: params.checkedBy || 'System',
    status: hasCritical ? 'CRITICAL' : hasHighOrMedium ? 'ATTENTION' : 'HEALTHY',
    appVersion: schemaState.appVersion || CURRENT_APP_VERSION,
    schemaVersion: schemaState.schemaVersion || 0,
    migrationVersion: schemaState.migrationVersion || 0,
    lastBackupAt: latestBackup?.createdAt,
    lastBackupVerified: latestBackup?.verified,
    recordCounts: countCollectionRecords(keys),
    timetableIntegrity: {
      hasPublished,
      revisionId,
      hasDraft,
      historyCount: history.length,
      scheduledSlots,
      clashCount,
    },
    issues,
    recentSyncErrorCount,
  };
}

export function createRecoveryLogEntry(
  params: Omit<RecoveryLogEntry, 'id' | 'timestamp'>
): RecoveryLogEntry {
  return {
    ...params,
    id: `rec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: Date.now(),
  };
}

/**
 * Determines which baseline seeded keys are safe to persist to Firestore after startup.
 * Never persists any default seed if Firestore hydration failed/timed out, and never
 * overwrites a collection document that already exists in Firestore (preserving admin deletions and customizations).
 */
export function resolveStartupSeedKeysToSync(params: {
  hydrated: boolean;
  hydratedDocIds: ReadonlySet<string> | string[];
  seededKeys: string[];
}): string[] {
  if (!params.hydrated || !Array.isArray(params.seededKeys) || params.seededKeys.length === 0) {
    return [];
  }
  const existingSet =
    params.hydratedDocIds instanceof Set
      ? params.hydratedDocIds
      : new Set(Array.isArray(params.hydratedDocIds) ? params.hydratedDocIds : []);
  return Array.from(new Set(params.seededKeys)).filter((key) => key && !existingSet.has(key));
}

