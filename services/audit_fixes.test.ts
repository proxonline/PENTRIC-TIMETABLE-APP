import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeUniqueSheetName, generateEntityCSV, generateAllTeachersCSV, generateMasterTeacherPDFBooklet } from './export_utils';
import { sanitizeCssTextForHtml2Canvas } from './imageExport';
import { Class, Subject, Teacher, TimetableGrid } from '../types';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('Security: firestore.rules denies all direct client reads and writes', () => {
  const rules = readProjectFile('firestore.rules');
  assert.match(rules, /allow\s+read,\s*write:\s*if\s+false\s*;/);
  assert.equal(/allow\s+read:\s*if\s+true/.test(rules), false);
});

test('Security: firebaseAdmin.ts has no client Firestore fallback', () => {
  const src = readProjectFile('services/firebaseAdmin.ts');
  assert.equal(/clientDb/.test(src), false);
  assert.equal(/from\s+['"]firebase\/firestore['"]/.test(src), false);
});

test('Security: server.ts removes hardcoded developer credentials, admin123 seeding, and weak headers', () => {
  const src = readProjectFile('server.ts');
  assert.equal(/oyalowoprox/i.test(src), false);
  assert.equal(/x-developer-password/i.test(src), false);
  assert.equal(/seedDefaultAdmin|hash\(['"]admin123['"]\)/i.test(src), false);
  assert.match(src, /timingSafeEqualStrings/);
  assert.match(src, /\/api\/auth\/first-run-setup/);
  assert.match(src, /\/api\/calendar\/my-link/);
  assert.match(src, /enqueueSyncKeyOperation/);
  assert.match(src, /indexOf\(['"]\.['"]\)/);
});

test('Security: UI and documentation contain no hardcoded credentials or developer passphrases', () => {
  const devModal = readProjectFile('components/DeveloperConsoleModal.tsx');
  const adminDash = readProjectFile('components/AdminDashboard.tsx');
  const teacherDash = readProjectFile('components/TeacherDashboard.tsx');
  const usersDoc = readProjectFile('USERS.md');
  const storageSrc = readProjectFile('services/storage.ts');

  assert.equal(/oyalowoprox/i.test(devModal), false);
  assert.equal(/x-developer-password/i.test(devModal), false);
  assert.equal(/x-developer-password/i.test(storageSrc), false);
  assert.equal(/confirmResetDefault|handleResetAdminPasswordToDefault/.test(adminDash), false);
  assert.equal(/admin123/.test(usersDoc), false);
  assert.equal(/token:\s*['"]master['"]/.test(teacherDash), false);
  assert.match(teacherDash, /fetchMyCalendarLink/);
});

test('Performance & Sync: storage.ts serializes writes, protects queued keys, and throttles heartbeats', () => {
  const storageSrc = readProjectFile('services/storage.ts');
  const indexSrc = readProjectFile('index.tsx');

  assert.match(storageSrc, /isKeyWriteActive/);
  assert.match(storageSrc, /enqueueKeyOp/);
  assert.match(storageSrc, /5\s*\*\s*60\s*\*\s*1000/);
  assert.match(indexSrc, /reconnectSSE\(\)/);
  const reloadMatches = indexSrc.match(/window\.location\.reload\s*\(/g) || [];
  assert.equal(reloadMatches.length, 1, 'Only manual ErrorBoundary recovery should call window.location.reload');
});

test('Download & Export: TeacherDashboard, PublicTimetable, and AdminDashboard expose timetable download controls', () => {
  const publicView = readProjectFile('components/PublicTimetable.tsx');
  const teacherDash = readProjectFile('components/TeacherDashboard.tsx');
  const adminDash = readProjectFile('components/AdminDashboard.tsx');

  assert.match(publicView, /generatePDF/);
  assert.match(publicView, /generateEntityCSV/);
  assert.match(publicView, /html2canvas/);

  assert.match(teacherDash, /generatePDF/);
  assert.match(teacherDash, /generateEntityCSV/);
  assert.match(teacherDash, /generateExcelWorkbook/);

  assert.match(adminDash, /generateEntityCSV/);
  assert.match(adminDash, /generateMasterTeacherPDFBooklet/);
  assert.match(adminDash, /generateAllTeachersCSV/);
  assert.match(adminDash, /teacherModalGridRef/);
  assert.match(adminDash, /Download Schedule/);
  assert.match(adminDash, /currentDisplayGrid/);
});

test('Export Utils: makeUniqueSheetName handles invalid characters, 31-char limit, and duplicates', () => {
  const used = new Set<string>();
  const s1 = makeUniqueSheetName('Very Long Teacher Name With:Invalid/Chars?*', used);
  const s2 = makeUniqueSheetName('Very Long Teacher Name With:Invalid/Chars?*', used);
  const s3 = makeUniqueSheetName('Very Long Teacher Name With:Invalid/Chars?*', used);

  assert.ok(s1.length <= 31);
  assert.ok(s2.length <= 31);
  assert.ok(s3.length <= 31);
  assert.equal(/[:\\/?*\[\]]/.test(s1), false);
  assert.notEqual(s1, s2);
  assert.notEqual(s2, s3);
  assert.equal(used.size, 3);
});

test('Export Utils: generateEntityCSV exports valid class CSV content and triggers cleanup safely', async () => {
  const origDocument = (globalThis as any).document;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  let capturedBlob: Blob | null = null;
  let downloadedFilename = '';
  let appended = false;
  let removed = false;
  let clicked = false;

  (globalThis as any).document = {
    body: {
      appendChild: () => { appended = true; },
      removeChild: () => { removed = true; }
    },
    createElement: () => ({
      href: '',
      download: '',
      style: {},
      click() {
        clicked = true;
        downloadedFilename = this.download;
      }
    })
  };
  URL.createObjectURL = ((blob: Blob) => {
    capturedBlob = blob;
    return 'blob:test-csv';
  }) as any;
  URL.revokeObjectURL = (() => {}) as any;

  try {
    const classes: Class[] = [
      { id: 'JS2A', name: 'JS2A', category: 'JSS', level: 'JUNIOR', stream: 'GENERAL' }
    ];
    const subjects: Subject[] = [
      { id: 'bst_1', name: 'BST (Basic Science and Technology)', code: 'BST', category: 'JSS', level: 'JUNIOR', stream: 'ALL', isCore: true, defaultPeriodCount: 3 }
    ];
    const teachers: Teacher[] = [
      { id: 't.one', name: 'Ada Lovelace', username: 'ada', recoveryCode: '123456', subjectsTaught: ['bst_1'], assignedClasses: ['JS2A'], availability: {}, isCompleted: true }
    ];
    const grid: TimetableGrid = {
      JS2A: {
        0: {
          0: { subjectId: 'bst_1', teacherId: 't.one' }
        }
      }
    };

    generateEntityCSV(grid, 'JS2A', 'CLASS', '', 'First Term', classes, subjects, teachers, []);

    assert.equal(appended, true);
    assert.equal(clicked, true);
    assert.equal(removed, true);
    assert.ok(downloadedFilename.endsWith('_JS2A_Timetable.csv'));
    assert.ok(capturedBlob !== null);

    const text = await (capturedBlob as Blob).text();
    assert.match(text, /OTA Total Academy/);
    assert.match(text, /MONDAY/);
    assert.match(text, /BST \(Basic Science and Technology\) \(Lovelace\)/);
  } finally {
    (globalThis as any).document = origDocument;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('Export Utils: generateAllTeachersCSV and generateMasterTeacherPDFBooklet export faculty timetables', async () => {
  const origDocument = (globalThis as any).document;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  let capturedBlob: Blob | null = null;
  const downloadedFilenames: string[] = [];

  (globalThis as any).document = {
    body: {
      appendChild: () => {},
      removeChild: () => {}
    },
    createElement: () => ({
      href: '',
      download: '',
      style: {},
      click() {
        downloadedFilenames.push(this.download);
      }
    })
  };
  URL.createObjectURL = ((blob: Blob) => {
    capturedBlob = blob;
    return 'blob:test-faculty-csv';
  }) as any;
  URL.revokeObjectURL = (() => {}) as any;

  try {
    const classes: Class[] = [
      { id: 'SS3A', name: 'SS3A', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE' }
    ];
    const subjects: Subject[] = [
      { id: 'chem_jamb', name: 'JAMB Chemistry', code: 'CHM', category: 'SSS_SCIENCE', level: 'SENIOR', stream: 'SCIENCE', isCore: true, defaultPeriodCount: 4 }
    ];
    const teachers: Teacher[] = [
      { id: 't.chem', name: 'Marie Curie', username: 'mcurie', recoveryCode: '654321', subjectsTaught: ['chem_jamb'], assignedClasses: ['SS3A'], availability: {}, isCompleted: true }
    ];
    const grid: TimetableGrid = {
      SS3A: {
        0: {
          1: { subjectId: 'chem_jamb', teacherId: 't.chem' }
        }
      }
    };

    generateAllTeachersCSV(grid, 'Pentric Academy', 'Second Term', classes, subjects, teachers, []);
    assert.ok(downloadedFilenames.some(f => f.endsWith('_All_Teachers_Timetable.csv')));
    assert.ok(capturedBlob !== null);
    const csvText = await (capturedBlob as Blob).text();
    assert.match(csvText, /TEACHER: "Marie Curie"/);
    assert.match(csvText, /JAMB Chemistry \(SS3A\)/);

    generateMasterTeacherPDFBooklet(grid, 'Pentric Academy', 'Second Term', classes, subjects, teachers, []);
  } finally {
    (globalThis as any).document = origDocument;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('Quota & Setup Safety: Firestore quota errors never trigger false First-Run Setup or infinite reconnect storms', () => {
  const fbAdmin = readProjectFile('services/firebaseAdmin.ts');
  const serverSrc = readProjectFile('server.ts');
  const authSrc = readProjectFile('components/Auth.tsx');

  // Circuit breaker, timeouts, and non-swallowing read helper in firebaseAdmin.ts
  assert.match(fbAdmin, /isFirestoreQuotaError/);
  assert.match(fbAdmin, /getOtaStoreDocWithStatus/);
  assert.match(fbAdmin, /getFirestoreHealthState/);
  assert.match(fbAdmin, /FIRESTORE_QUOTA_COOLDOWN_MS/);
  assert.match(fbAdmin, /if \(quotaErr \|\| isTimeout \|\| attempt === 2\)/);

  // server.ts blocks setup when not hydrated, checks txAdmins, uses single-pass onSnapshot hydration, and backs off on errors
  assert.match(serverSrc, /storeHydrationState/);
  assert.match(serverSrc, /shouldAllowDirectFirestoreFallbackRead/);
  assert.match(serverSrc, /hydrateAndListenOnce/);
  assert.match(serverSrc, /if \(!txAdmins\)/);
  assert.match(serverSrc, /dbUnavailable:\s*true/);
  assert.equal(/setupServerFirestoreListeners\(\);\s*\n\s*\/\/ If startup Firestore read timed out/.test(serverSrc), false);

  // Auth.tsx handles dbUnavailable honestly and applies AbortController timeouts
  assert.match(authSrc, /dbStatusNotice/);
  assert.match(authSrc, /data\.dbUnavailable === true/);
  assert.match(authSrc, /new AbortController\(\)/);
  assert.equal(/setInterval\(checkServerApproval,\s*2500\)/.test(authSrc), false);

  // Additional quota protections: explorer caching/in-memory fast path, no duplicate backup chunks in ota_app_store, and unhydrated write guards
  assert.match(serverSrc, /firebaseExplorerCache/);
  assert.match(serverSrc, /clearFirebaseExplorerCache/);
  assert.match(serverSrc, /wroteAdminSubcollection/);
  assert.match(serverSrc, /!txUpdated && !isFirestoreKeyWriteActive\(k\) && storeHydrationState === 'hydrated'/);
});

test('Export Quality & Cross-Device PNG: no Manual/Locked labels in downloads and oklch/color-mix CSS is sanitized', () => {
  const exportSrc = readProjectFile('services/export_utils.ts');
  const adminSrc = readProjectFile('components/AdminDashboard.tsx');
  const teacherSrc = readProjectFile('components/TeacherDashboard.tsx');
  const publicSrc = readProjectFile('components/PublicTimetable.tsx');
  const gridSrc = readProjectFile('components/TimetableGrid.tsx');

  // PDF/booklet exports must never print (Manual) or (Locked) under subjects
  assert.equal(/\(Manual\)/.test(exportSrc), false);
  assert.equal(/\(Locked\)/.test(exportSrc), false);

  // Manual lock corner icon is marked hidden for PNG export snapshots
  assert.match(gridSrc, /data-export-hide="true"/);

  // All PNG export call sites use the cross-device imageExport helper
  assert.match(adminSrc, /exportTimetableElementAsPng/);
  assert.match(teacherSrc, /exportTimetableElementAsPng/);
  assert.match(publicSrc, /exportTimetableElementAsPng/);
  assert.match(publicSrc, /exportNotice/);

  // Nested Tailwind v4 color functions and backdrop-filter are stripped cleanly
  const sampleCss =
    ':root { --c1: oklch(0.6 0.2 250 / 0.5); --c2: color-mix(in oklab, oklch(0.5 0.1 120) 40%, transparent); } .card { backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); color: oklch(0.2 0.05 260); }';
  const sanitized = sanitizeCssTextForHtml2Canvas(sampleCss, 'rgb(15, 23, 42)');
  assert.equal(/(?:oklch|oklab|color-mix)\s*\(/i.test(sanitized), false);
  assert.equal(/backdrop-filter/i.test(sanitized), false);
});

test('Admin Password Advisory: admins are advised inside dashboard without blocking login, and server fails closed on missing credentials', () => {
  const serverSrc = readProjectFile('server.ts');
  const authSrc = readProjectFile('components/Auth.tsx');
  const adminSrc = readProjectFile('components/AdminDashboard.tsx');

  // Auth.tsx skips blocking forced-password-change screen for ADMIN logins
  assert.match(authSrc, /if \(data\.mustChangePassword && data\.user\?\.role !== 'ADMIN'\)/);

  // AdminDashboard.tsx no longer auto-opens the blocking modal and shows a dismissible advisory banner
  assert.equal(/if \(me\.mustChangePassword\)\s*\{\s*setShowMandatoryPasswordModal\(true\);/.test(adminSrc), false);
  assert.match(adminSrc, /currentUser\?\.mustChangePassword && !dismissPasswordAdvice/);
  assert.match(adminSrc, /Password change recommended\./);
  assert.equal(/Password Update Required/.test(adminSrc), false);

  // server.ts rehydrates ota_admins and vault during fallback read, and STILL fails closed when !storedCredential
  assert.match(serverSrc, /getOtaStoreDocFromFirestore\('ota_admins'\)/);
  assert.match(serverSrc, /if \(!storedCredential && shouldAllowDirectFirestoreFallbackRead\(\)\)/);
  assert.match(serverSrc, /code:\s*'CREDENTIAL_MISSING'/);
  assert.match(serverSrc, /No password is set for this account yet\. Use Forgot Password to set a new password\./);
  assert.ok(serverSrc.includes("if (typeof targetAccount.password !== 'string' || !/^\\$2[aby]\\$/.test(targetAccount.password))"));
});
