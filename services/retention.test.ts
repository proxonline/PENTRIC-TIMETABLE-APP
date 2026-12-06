import test from 'node:test';
import assert from 'node:assert/strict';
import {
  enforceListRetentionAndBudget,
  FIRESTORE_SAFE_DOC_BYTES,
  getUtf8ByteLength,
  MAX_PROFILE_PICTURE_CHARS
} from './retention';

test('ota_history_v2 keeps only the newest 6 snapshots chronologically', () => {
  const history = Array.from({ length: 12 }, (_, idx) => ({
    id: `h_${idx + 1}`,
    timestamp: 1_000 + idx * 100,
    slots: []
  }));
  const trimmed = enforceListRetentionAndBudget('ota_history_v2', history);
  assert.equal(trimmed.length, 6);
  assert.deepEqual(
    trimmed.map((item) => item.id),
    ['h_7', 'h_8', 'h_9', 'h_10', 'h_11', 'h_12']
  );
});

test('ota_requests_v2 preserves all PENDING requests ahead of resolved requests', () => {
  const resolved = Array.from({ length: 240 }, (_, idx) => ({
    id: `res_${idx}`,
    status: 'APPROVED',
    createdAt: 1_000 + idx
  }));
  const pending = [
    { id: 'pend_1', status: 'PENDING', createdAt: 10 },
    { id: 'pend_2', status: 'PENDING', createdAt: 20 }
  ];
  const trimmed = enforceListRetentionAndBudget('ota_requests_v2', [...resolved, ...pending]);
  assert.equal(trimmed.length, 200);
  const pendingIds = trimmed.filter((r) => r.status === 'PENDING').map((r) => r.id);
  assert.deepEqual(pendingIds, ['pend_1', 'pend_2']);
  // Remaining 198 slots should keep the newest resolved items
  assert.equal(trimmed.some((r) => r.id === 'res_239'), true);
  assert.equal(trimmed.some((r) => r.id === 'res_0'), false);
});

test('ota_teachers_v3 never evicts teachers and strips only oversized profilePicture', () => {
  const hugeAvatar = 'data:image/jpeg;base64,' + 'A'.repeat(MAX_PROFILE_PICTURE_CHARS + 500);
  const smallAvatar = 'data:image/jpeg;base64,' + 'B'.repeat(2_000);
  const teachers = [
    { id: 't1', name: 'Teacher One', profilePicture: hugeAvatar },
    { id: 't2', name: 'Teacher Two', profilePicture: smallAvatar },
    { id: 't3', name: 'Teacher Three' }
  ];

  const sanitized = enforceListRetentionAndBudget('ota_teachers_v3', teachers);
  assert.equal(sanitized.length, 3);
  assert.equal('profilePicture' in sanitized[0], false);
  assert.equal(sanitized[1].profilePicture, smallAvatar);
  assert.equal(sanitized[2].name, 'Teacher Three');
});

test('pending verification and reset lists prune expired records', () => {
  const now = Date.now();
  const records = [
    { email: 'expired@school.edu', expiresAt: now - 5_000 },
    { email: 'active@school.edu', expiresAt: now + 60_000 }
  ];

  const verifications = enforceListRetentionAndBudget('ota_pending_verifications_v1', records);
  assert.deepEqual(verifications.map((r) => r.email), ['active@school.edu']);

  const resets = enforceListRetentionAndBudget('ota_pending_password_resets_v1', records);
  assert.deepEqual(resets.map((r) => r.email), ['active@school.edu']);
});

test('payload byte budget drops oldest items when exceeding FIRESTORE_SAFE_DOC_BYTES', () => {
  const chunk = 'X'.repeat(120_000);
  const notifications = Array.from({ length: 10 }, (_, idx) => ({
    id: `n_${idx}`,
    timestamp: 1_000 + idx,
    message: chunk
  }));

  const bounded = enforceListRetentionAndBudget('ota_notifications_v2', notifications);
  assert.ok(bounded.length < 10);
  assert.ok(bounded.length >= 1);
  assert.equal(bounded[0].id, 'n_9');
  assert.ok(getUtf8ByteLength({ payload: bounded, updatedAt: Date.now() }) <= FIRESTORE_SAFE_DOC_BYTES);
});
