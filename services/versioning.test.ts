import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENT_APP_VERSION,
  CURRENT_BUILD_NUMBER,
  CURRENT_VERSION_NAME,
  DEFAULT_RELEASE_MANIFEST,
  HARMONY_RELEASE,
  LEGACY_BASELINE_RELEASE,
  SENTINEL_RELEASE,
  VANGUARD_RELEASE,
  compareReleases,
  compareSemVer,
  formatReleaseDate,
  getPendingWhatsNewReleases,
  getPublishedReleases,
  isValidReleaseStatusTransition,
  sortReleasesDescending,
  validateReleaseReadiness,
} from './versioning';
import { ReleaseAcknowledgement, ReleaseRecord } from '../types';

test('SemVer comparison and descending release sorting order accurately', () => {
  assert.equal(compareSemVer('3.1.0', '3.0.0') > 0, true);
  assert.equal(compareSemVer('3.0.10', '3.0.2') > 0, true);
  assert.equal(compareSemVer('3.1.0', '3.1.0'), 0);

  const sorted = sortReleasesDescending(DEFAULT_RELEASE_MANIFEST);
  assert.equal(sorted[0].version, CURRENT_APP_VERSION);
  assert.equal(sorted[1].version, '3.2.0');
  assert.equal(sorted[2].version, '3.1.0');
  assert.equal(sorted[3].version, '3.0.0');
  assert.equal(CURRENT_VERSION_NAME, 'Vanguard');
  assert.equal(CURRENT_BUILD_NUMBER, 330);
});

test('Honest historical baseline preserves incomplete status and never fabricates release date', () => {
  assert.equal(LEGACY_BASELINE_RELEASE.isHistoricalIncomplete, true);
  assert.equal(LEGACY_BASELINE_RELEASE.releaseDate, null);
  assert.match(formatReleaseDate(LEGACY_BASELINE_RELEASE), /Undocumented/i);
});

test('What\'s New filters out historical baselines and already-acknowledged releases per user', () => {
  const userA = 't_alpha';
  const userB = 't_beta';

  const acks: ReleaseAcknowledgement[] = [
    {
      id: `${SENTINEL_RELEASE.id}__${userA}`,
      releaseId: SENTINEL_RELEASE.id,
      version: SENTINEL_RELEASE.version,
      userId: userA,
      userRole: 'TEACHER',
      acknowledgedAt: Date.now(),
      action: 'DISMISSED',
    },
    {
      id: `${HARMONY_RELEASE.id}__${userA}`,
      releaseId: HARMONY_RELEASE.id,
      version: HARMONY_RELEASE.version,
      userId: userA,
      userRole: 'TEACHER',
      acknowledgedAt: Date.now(),
      action: 'DISMISSED',
    },
    {
      id: `${VANGUARD_RELEASE.id}__${userA}`,
      releaseId: VANGUARD_RELEASE.id,
      version: VANGUARD_RELEASE.version,
      userId: userA,
      userRole: 'TEACHER',
      acknowledgedAt: Date.now(),
      action: 'DISMISSED',
    },
  ];

  // User A already acknowledged Sentinel, Harmony & Vanguard -> nothing pending
  assert.equal(getPendingWhatsNewReleases(DEFAULT_RELEASE_MANIFEST, userA, acks).length, 0);

  // User B has NOT acknowledged -> gets Vanguard (latest first), Harmony, and Sentinel (NOT incomplete 3.0.0 baseline)
  const pendingForB = getPendingWhatsNewReleases(DEFAULT_RELEASE_MANIFEST, userB, acks);
  assert.equal(pendingForB.length, 3);
  assert.equal(pendingForB[0].id, VANGUARD_RELEASE.id);
  assert.equal(pendingForB[1].id, HARMONY_RELEASE.id);
  assert.equal(pendingForB[2].id, SENTINEL_RELEASE.id);
});

test('Release comparison calculates deltas and intermediate migrations accurately', () => {
  const comparison = compareReleases(
    SENTINEL_RELEASE,
    VANGUARD_RELEASE,
    DEFAULT_RELEASE_MANIFEST
  );
  assert.equal(comparison.versionDirection, 'UPGRADE');
  assert.equal(comparison.buildDelta, 20);
  assert.equal(comparison.schemaVersionDelta, 2);
  assert.equal(comparison.backwardCompatible, true);
  assert.ok(comparison.requiredMigrations.includes('003_curriculum_preservation_and_coteach'));
  assert.ok(comparison.requiredMigrations.includes('004_jamb_timetable_support'));
  assert.ok(comparison.combinedNewFeatures.length > 0);
});

test('Release lifecycle transition & readiness guards block incomplete/conflicting/critical publishes', () => {
  assert.equal(isValidReleaseStatusTransition('DRAFT', 'TESTING'), true);
  assert.equal(isValidReleaseStatusTransition('STAGED', 'PUBLISHED'), true);
  assert.equal(isValidReleaseStatusTransition('PUBLISHED', 'ROLLED_BACK'), true);
  assert.equal(isValidReleaseStatusTransition('PUBLISHED', 'DRAFT'), false);

  const conflictCandidate: Partial<ReleaseRecord> = {
    id: 'PENTRIC-DUP-310',
    version: '3.1.0',
    versionName: 'Duplicate',
    buildNumber: 311,
    description: 'Attempts duplicate SemVer publication.',
    newFeatures: ['Duplicate check'],
  };
  const conflictCheck = validateReleaseReadiness(conflictCandidate, DEFAULT_RELEASE_MANIFEST);
  assert.equal(conflictCheck.ready, false);
  assert.ok(conflictCheck.errors.some((e) => /already published/i.test(e)));

  const validCandidate: Partial<ReleaseRecord> = {
    id: 'PENTRIC-NEXT-340',
    version: '3.4.0',
    versionName: 'Horizon',
    buildNumber: 340,
    description: 'Next additive release with verified compatibility.',
    improvements: ['Additive scheduling polish'],
  };
  assert.equal(validateReleaseReadiness(validCandidate, DEFAULT_RELEASE_MANIFEST).ready, true);
  assert.equal(getPublishedReleases(DEFAULT_RELEASE_MANIFEST).length, 4);
});
