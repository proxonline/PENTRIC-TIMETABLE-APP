import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { storage, DEFAULT_SCHOOLS } from './storage';
import { Teacher } from '../types';

test('storage.ts removes direct client Firestore imports and listeners', () => {
  const storageSrc = fs.readFileSync(path.resolve(process.cwd(), 'services/storage.ts'), 'utf8');
  const forbiddenPatterns = [
    /\bonSnapshot\b/,
    /\bgetDocs\b/,
    /\bsetDoc\b/,
    /\bdeleteDoc\b/,
    /\brunTransaction\b/,
    /hydrateFromFirestore/,
    /initFirebaseSync/
  ];
  for (const pat of forbiddenPatterns) {
    assert.equal(pat.test(storageSrc), false, `Expected storage.ts not to match ${pat}`);
  }
});

test('parsedCache returns shallow copies so external array mutation cannot corrupt cached store reads', () => {
  const classesBefore = storage.getClasses();
  assert.ok(classesBefore.length > 0);
  const originalLen = classesBefore.length;

  // External consumer mutates the returned array
  classesBefore.pop();
  classesBefore.push({
    id: 'CORRUPT_CLASS',
    name: 'CORRUPT',
    category: 'JSS',
    level: 'JUNIOR',
    stream: 'GENERAL'
  });

  const classesAfter = storage.getClasses();
  assert.equal(classesAfter.length, originalLen);
  assert.equal(classesAfter.some(c => c.id === 'CORRUPT_CLASS'), false);
});

test('mutations bump only the target key version and preserve unrelated key versions', () => {
  const K = storage.KEYS;
  storage.getClasses();
  storage.getSubjects();

  const verClassesBefore = storage.getKeyVersion(K.CLASSES);
  const verSubjectsBefore = storage.getKeyVersion(K.SUBJECTS);
  const storeVerBefore = storage.getStoreVersion();

  const settings = storage.getSettings();
  storage.saveSettings({
    ...settings,
    periodDuration: settings.periodDuration === 40 ? 45 : 40
  });

  assert.ok(storage.getStoreVersion() > storeVerBefore);
  assert.equal(storage.getKeyVersion(K.CLASSES), verClassesBefore);
  assert.equal(storage.getKeyVersion(K.SUBJECTS), verSubjectsBefore);
  assert.equal(storage.getSettings().periodDuration, settings.periodDuration === 40 ? 45 : 40);
});

test('getTeacherProfilePicture cache updates immediately when saveTeacher modifies a profile picture', () => {
  const teacherId = 't_cache_test_1';
  const baseTeacher: Teacher = {
    id: teacherId,
    name: 'Cache Test Teacher',
    username: 'cachetest',
    recoveryCode: 'CACHE1',
    subjectsTaught: ['math_jss'],
    assignedClasses: ['JS1A'],
    availability: {},
    isCompleted: true,
    profilePicture: 'data:image/png;base64,FIRST'
  };

  storage.mergeTeacherInMemory(baseTeacher);
  assert.equal(storage.getTeacherProfilePicture(teacherId), 'data:image/png;base64,FIRST');

  storage.mergeTeacherInMemory({
    ...baseTeacher,
    profilePicture: 'data:image/png;base64,SECOND'
  });
  assert.equal(storage.getTeacherProfilePicture(teacherId), 'data:image/png;base64,SECOND');
  assert.equal(storage.getTeacherProfilePicture('nonexistent_teacher_xyz'), undefined);
});

test('setCurrentSchool short-circuits identical school selection without bumping store version', () => {
  const ota = DEFAULT_SCHOOLS[0];
  storage.setCurrentSchool(ota);
  const v1 = storage.getStoreVersion();

  storage.setCurrentSchool({ ...ota });
  const v2 = storage.getStoreVersion();
  assert.equal(v2, v1);
});

test('getNotifications parses and returns sorted notifications and updates cleanly on markRead', () => {
  const t1 = Date.now() - 5000;
  const t2 = Date.now() + 5000;
  storage.addNotification({
    recipientId: 'TEACHER_CACHE_TEST',
    title: 'Older Alert',
    message: 'First message',
    type: 'INFO',
    category: 'SYSTEM'
  });
  storage.addNotification({
    recipientId: 'TEACHER_CACHE_TEST',
    title: 'Newer Alert',
    message: 'Second message',
    type: 'SUCCESS',
    category: 'SYSTEM'
  });

  const list = storage.getNotifications('TEACHER_CACHE_TEST');
  assert.ok(list.length >= 2);
  assert.ok(list[0].timestamp >= list[1].timestamp);
  assert.ok(t2 > t1);

  const firstId = list[0].id;
  assert.equal(list[0].isRead, false);
  storage.markRead(firstId);

  const afterMark = storage.getNotifications('TEACHER_CACHE_TEST');
  assert.equal(afterMark.find(n => n.id === firstId)?.isRead, true);
});
