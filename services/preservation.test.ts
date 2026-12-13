import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  BACKUP_PROTECTED_KEYS,
  MigrationDefinition,
  createVerifiedBackupPackage,
  isMarkedTestRecord,
  runDatabaseIntegrityCheck,
  runSequentialMigrations,
  validateRestorePayload,
  verifyAndDecodeBackupPackage,
} from './preservation';

const TEST_KEY = crypto.scryptSync('test-backup-encryption-secret', 'pentric-salt', 32);

function makeSampleStoreKeys() {
  return {
    ota_schools_v1: [{ id: 'ota_total_academy', name: 'OTA Total Academy', code: 'OTA' }],
    ota_admins: [{ id: 'admin_1', username: 'admin', name: 'Principal Admin', tier: 'SUPER_ADMIN' }],
    ota_teachers_v3: [
      {
        id: 't_real_1',
        name: 'Mr. Emmanuel Test-Name',
        username: 'emmanuel',
        contactEmail: 'emmanuel@otaacademy.edu',
        isApproved: true,
        isCompleted: true,
        subjectsTaught: ['MATH'],
        assignedClasses: ['JS1A'],
      },
    ],
    ota_classes: [{ id: 'JS1A', name: 'JSS 1A', category: 'JUNIOR', stream: 'GENERAL' }],
    ota_subjects_v2: [{ id: 'MATH', name: 'Mathematics', code: 'MTH', periodsPerWeek: 5 }],
    ota_settings_v3: {
      schoolName: 'OTA Total Academy',
      currentSession: '2026/2027',
      currentTerm: '2nd Term',
      schoolStartTime: '07:55',
      periodDuration: 45,
    },
    ota_timetable_v2: {
      _revisionId: 4,
      JS1A: {
        0: {
          0: { subjectId: 'MATH', teacherId: 't_real_1', teacherName: 'Mr. Emmanuel Test-Name' },
        },
      },
    },
  };
}

test('AES-256-GCM chunked backup package creates, verifies SHA-256, and detects tampering', () => {
  const keys = makeSampleStoreKeys();
  const pkg = createVerifiedBackupPackage({
    keys,
    vault: { admin_1: { passwordHash: 'hashed' } },
    encryptionKey: TEST_KEY,
    createdBy: 'UnitTest',
    reason: 'MANUAL',
    note: 'Pre-upgrade safety checkpoint',
  });

  assert.equal(pkg.metadata.verified, true);
  assert.equal(pkg.metadata.encrypted, true);
  assert.ok(pkg.chunks.length >= 1);
  assert.equal(pkg.metadata.collections['ota_teachers_v3'], 1);

  const roundtrip = verifyAndDecodeBackupPackage(pkg.metadata, pkg.chunks, TEST_KEY);
  assert.equal(roundtrip.valid, true);
  assert.equal(roundtrip.snapshot?.keys['ota_settings_v3']?.schoolStartTime, '07:55');

  // Wrong key must reject decryption
  const wrongKey = crypto.scryptSync('wrong-key', 'pentric-salt', 32);
  assert.equal(verifyAndDecodeBackupPackage(pkg.metadata, pkg.chunks, wrongKey).valid, false);

  // Tampered checksum must fail verification
  const tamperedMeta = { ...pkg.metadata, checksumSha256: '0'.repeat(64) };
  assert.equal(verifyAndDecodeBackupPackage(tamperedMeta, pkg.chunks, TEST_KEY).valid, false);

  // Missing chunk must fail verification
  assert.equal(verifyAndDecodeBackupPackage(pkg.metadata, [], TEST_KEY).valid, false);
});

test('Sequential migrations preserve custom settings, prevent duplicates, and roll back cleanly on failure', () => {
  const keys = makeSampleStoreKeys();

  // First run executes migrations 1 & 2
  const firstRun = runSequentialMigrations({
    keys,
    actor: 'TestRunner',
  });
  assert.equal(firstRun.success, true);
  assert.equal(firstRun.executedEntries.length, 2);
  // Custom settings preserved, missing fields filled additively
  assert.equal(keys.ota_settings_v3.currentSession, '2026/2027');
  assert.equal(keys.ota_settings_v3.schoolStartTime, '07:55');
  assert.equal(keys.ota_settings_v3.periodDuration, 45);
  assert.equal((keys as any).ota_settings_v3.maxWeeklyPeriodsPerTeacher, 30);

  // Second run executes ZERO migrations (duplicate execution guard)
  const secondRun = runSequentialMigrations({
    keys,
    actor: 'TestRunner',
  });
  assert.equal(secondRun.success, true);
  assert.equal(secondRun.executedEntries.length, 0);

  // Failing migration 3 must roll back keys to exact pre-migration state
  const failingMigration: MigrationDefinition = {
    migrationId: '003_simulated_failure',
    version: 3,
    name: 'Simulated Partial Write Failure',
    description: 'Corrupts teachers then throws to test rollback.',
    affectedCollections: ['ota_teachers_v3'],
    up: (k) => {
      k['ota_teachers_v3'] = [];
      throw new Error('Simulated crash mid-migration');
    },
  };

  const failedRun = runSequentialMigrations({
    keys,
    actor: 'TestRunner',
    migrations: [failingMigration],
  });
  assert.equal(failedRun.success, false);
  assert.equal(failedRun.rolledBack, true);
  assert.equal(keys.ota_teachers_v3.length, 1);
  assert.equal(keys.ota_teachers_v3[0].id, 't_real_1');
});

test('Explicit test-record detection avoids false positives on real teachers and validateRestorePayload blocks empty/corrupt restores', () => {
  // Real teacher even if name contains substring "Test" is NOT deleted without explicit metadata
  assert.equal(
    isMarkedTestRecord({
      id: 't_real_faculty_88',
      name: 'Mrs. Grace Test-Account',
      contactEmail: 'grace@otaacademy.edu',
    }),
    false
  );
  // Explicit metadata flag marks test records deterministically
  assert.equal(
    isMarkedTestRecord({
      id: 't_custom_99',
      name: 'Sandbox Teacher',
      isTestRecord: true,
    }),
    true
  );

  // Restore validation guards
  assert.equal(validateRestorePayload({}).valid, false);
  assert.equal(
    validateRestorePayload({
      ota_admins: [{ id: 'admin_1', username: 'admin' }],
      ota_settings_v3: { schoolName: 'OTA' },
    }).valid,
    true
  );

  // Protected keys include all core institutional state
  assert.ok(BACKUP_PROTECTED_KEYS.includes('ota_teachers_v3'));
  assert.ok(BACKUP_PROTECTED_KEYS.includes('ota_timetable_v2'));
  assert.ok(BACKUP_PROTECTED_KEYS.includes('ota_timetable_draft_v1'));
  assert.ok(BACKUP_PROTECTED_KEYS.includes('ota_settings_v3'));
});

test('Integrity audit flags orphaned teacher references in timetable slots cleanly', () => {
  const keys = makeSampleStoreKeys();
  // Inject an orphaned slot referencing non-existent teacher
  (keys.ota_timetable_v2.JS1A[0] as any)[1] = {
    subjectId: 'MATH',
    teacherId: 't_deleted_ghost',
    teacherName: 'Deleted Ghost',
  };

  const report = runDatabaseIntegrityCheck({
    keys,
    backups: [],
    recentSyncErrors: [],
    checkedBy: 'UnitTest',
  });

  const brokenRefIssue = report.issues.find((i) => i.id === 'broken_teacher_refs');
  assert.ok(brokenRefIssue);
  assert.equal(brokenRefIssue.category, 'BROKEN_REFERENCE');
  assert.equal(brokenRefIssue.affectedCount, 1);
});
