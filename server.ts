import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {
  buildEmailTemplate,
  escapeEmailHtml,
  hashOtpCode,
  isValidEmailAddress,
  maskEmailAddress,
  sendDeveloperReportEmail,
  sendEmailMessage,
  sendPasswordResetEmail,
  sendVerificationEmail,
  verifyHashedOtpCode
} from './services/emailDispatcher';
import { ALL_SUBJECTS, ALL_CLASSES } from './constants';
import {
  GeminiConfigurationError,
  runServerChatModeration,
  runServerComfortOptimization,
  runServerConflictFix,
  runServerErrorAnalysis,
  runServerLearnReference,
  runServerLightningAnalysis,
  runServerTimetableAudit,
} from './services/geminiServer';
import {
  adminAuth,
  adminDb,
  getOtaStoreDocFromFirestore,
  getOtaStoreDocWithStatus,
  syncOtaStoreDocToFirestore,
  updateOtaStoreListInFirestore,
  deleteOtaStoreDocFromFirestore,
  syncSchoolDocToFirestore,
  deleteSchoolDocFromFirestore,
  isFirestoreKeyWriteActive,
  getLastFirestoreWriteAt,
  hasAdminCredentials,
  getFirestoreHealthState,
  isFirestoreQuotaError,
  markFirestoreError,
  clearFirestoreQuotaState,
} from './services/firebaseAdmin';
import { bindTeacherToTimetableGrid, unbindStaleTeacherSlotsFromGrid } from './services/teacherAutoBind';
import { findTimetableClashes, isPlaceholderOrSystemTeacherId } from './services/clashDetection';
import {
  DEFAULT_JAMB_CONFIG,
  filterJambAssignmentsForTeacher,
  normalizeJambAssignment,
  normalizeJambConfig,
  normalizeJambSubject,
  syncJambSubjectTeacherDeltaToAssignments,
  syncTeacherAssignmentsForSelection,
  syncTeacherJambSubjectMembership,
  validateJambAssignment
} from './services/jamb';
import { enforceListRetentionAndBudget, MAX_PROFILE_PICTURE_CHARS } from './services/retention';
import firebaseConfigJson from './firebase-applet-config.json' with { type: 'json' };
import {
  CURRENT_APP_VERSION,
  CURRENT_BUILD_NUMBER,
  CURRENT_MIGRATION_VERSION,
  CURRENT_RELEASE_ID,
  CURRENT_SCHEMA_VERSION,
  CURRENT_VERSION_NAME,
  DEFAULT_RELEASE_MANIFEST,
  compareReleases,
  getPendingWhatsNewReleases,
  getPublishedReleases,
  isValidReleaseStatusTransition,
  sortReleasesDescending,
  validateReleaseReadiness,
} from './services/versioning';
import {
  BACKUP_PROTECTED_KEYS,
  BackupChunkDoc,
  DEFAULT_BACKUP_RETENTION_LIMIT,
  MIGRATION_REGISTRY,
  createInitialSchemaState,
  createRecoveryLogEntry,
  createVerifiedBackupPackage,
  deepClone,
  isMarkedTestRecord,
  resolveStartupSeedKeysToSync,
  runDatabaseIntegrityCheck,
  runSequentialMigrations,
  validateRestorePayload,
  verifyAndDecodeBackupPackage,
} from './services/preservation';
import type {
  BackupMetadata,
  IntegrityReport,
  RecoveryLogEntry,
  ReleaseAcknowledgement,
  ReleaseRecord,
} from './types';

const app = express();
app.set('trust proxy', 1);
function resolveServerPort(): number {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' || arg === '-p') {
      const next = Number(argv[i + 1]);
      if (Number.isFinite(next) && next > 0) return next;
    } else if (arg.startsWith('--port=')) {
      const val = Number(arg.split('=')[1]);
      if (Number.isFinite(val) && val > 0) return val;
    }
  }
  const envPort = Number(process.env.PORT);
  const nginxPort = Number(process.env.NGINX_PORT);
  const defaultAppPort = Number(process.env.DEFAULT_APP_PORT) || 3000;
  if (process.env.NODE_ENV !== 'production' && nginxPort && envPort === nginxPort) {
    return defaultAppPort;
  }
  return (Number.isFinite(envPort) && envPort > 0) ? envPort : 3000;
}
const PORT = resolveServerPort();

const INSECURE_JWT_PLACEHOLDERS = new Set([
  'ota_smart_secret_key_2026',
  'ota_smart_secret_key_dev',
  'changeme',
  'secret'
]);
const rawJwtEnv = (process.env.JWT_SECRET || '').trim();
let resolvedJwtSecret = rawJwtEnv;
if (!resolvedJwtSecret || (process.env.NODE_ENV === 'production' && INSECURE_JWT_PLACEHOLDERS.has(resolvedJwtSecret))) {
  if (process.env.NODE_ENV === 'production') {
    console.warn('[Auth Security] JWT_SECRET is not set (or uses a placeholder) in production. Generating an ephemeral 256-bit runtime secret. Set JWT_SECRET in your Render Environment Variables so login sessions remain valid across restarts.');
    resolvedJwtSecret = crypto.randomBytes(32).toString('hex');
  } else {
    resolvedJwtSecret = 'ota_smart_secret_key_dev';
  }
}
const JWT_SECRET = resolvedJwtSecret;
const DEVELOPER_PASSPHRASE = (process.env.DEVELOPER_PASSPHRASE || '').trim();
const DEVELOPER_EMAIL = (process.env.DEVELOPER_EMAIL || '').trim().toLowerCase();
const DEFAULT_DEVELOPER_ADMIN_USERNAME = (process.env.DEVELOPER_ADMIN_USERNAME || 'proxonline26').trim();

interface StoredDeveloperAuth {
  username: string;
  passwordHash: string;
  claimedAt: number;
  updatedAt: number;
}
let storedDeveloperAuth: StoredDeveloperAuth | null = null;
let devSetupInFlight = false;

function isEnvDeveloperPassphraseActive(): boolean {
  return process.env.NODE_ENV === 'production'
    ? DEVELOPER_PASSPHRASE.length >= 16
    : DEVELOPER_PASSPHRASE.length > 0;
}

function getDeveloperAuthMode(): 'env' | 'stored' | 'none' {
  if (isEnvDeveloperPassphraseActive()) return 'env';
  if (storedDeveloperAuth && typeof storedDeveloperAuth.passwordHash === 'string' && storedDeveloperAuth.passwordHash.length > 0) {
    return 'stored';
  }
  return 'none';
}

function isDeveloperPortalReady(): boolean {
  return getDeveloperAuthMode() !== 'none';
}

if (!isEnvDeveloperPassphraseActive()) {
  console.info('[Developer Console] DEVELOPER_PASSPHRASE env is unset; using one-time persisted developer admin claim (default username: proxonline26) when first unlocked.');
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function getClientIp(req: express.Request): string {
  return (String(req.headers['x-forwarded-for'] || '') || req.socket.remoteAddress || 'ip').split(',')[0].trim();
}

function authenticateUser(req: express.Request): { authenticated: boolean; user?: any; error?: string } {
  const authHeader = req.headers.authorization || (req.query.token as string);
  if (!authHeader) {
    return { authenticated: false, error: 'Authorization header required' };
  }
  const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : String(authHeader).trim();
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    return { authenticated: true, user: decoded };
  } catch (err: any) {
    return { authenticated: false, error: 'Invalid or expired token' };
  }
}

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = authenticateUser(req);
  if (!auth.authenticated || !auth.user) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Authentication required' });
  }
  (req as any).user = auth.user;
  next();
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = authenticateUser(req);
  if (!auth.authenticated || !auth.user || auth.user.role !== 'ADMIN') {
    return res.status(403).json({ success: false, error: 'Forbidden: Administrator credentials required' });
  }
  (req as any).user = auth.user;
  next();
}

function verifyDeveloperAccess(req: express.Request): boolean {
  if (!isDeveloperPortalReady()) return false;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as any;
      if (decoded && decoded.role === 'DEVELOPER') {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function requireDeveloper(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!isDeveloperPortalReady()) {
    return res.status(503).json({ success: false, error: 'Developer console has not been initialized yet. Open the Developer Console to claim access or configure DEVELOPER_PASSPHRASE.' });
  }
  if (!verifyDeveloperAccess(req)) {
    return res.status(401).json({ success: false, error: 'Unauthorized: Developer authorization required' });
  }
  next();
}

process.on('uncaughtException', (err) => {
  console.error('[Uncaught Exception]', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Unhandled Rejection]', reason);
});

// Enable CORS for all shareable links & external devices
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Resilient Request Abort & Premature Socket Close Handling
app.use((req, res, next) => {
  let isAborted = false;
  req.on('aborted', () => {
    isAborted = true;
  });
  req.on('close', () => {
    if (!res.writableEnded) {
      isAborted = true;
    }
  });
  (req as any).isAborted = () => isAborted;
  next();
});

app.use(express.json({ limit: '25mb' }));

let resolveStartupReady!: () => void;
const startupReadyPromise = new Promise<void>((resolve) => {
  resolveStartupReady = resolve;
});

// Ensure API routes wait for Firestore hydration (except instant liveness probe /api/health)
app.use('/api', (req, _res, next) => {
  if (req.path === '/health') return next();
  startupReadyPromise.then(() => next()).catch(() => next());
});

// Runtime in-memory cache strictly backed by Firebase Firestore (zero local disk storage)
interface StoreData {
  version: number;
  keys: Record<string, any>;
}

let store: StoreData = {
  version: Date.now(),
  keys: {}
};

function saveStoreToDisk(_immediate = false) {
  // No-op: All persistence is handled strictly in Firebase Firestore.
}

function checkAndSyncFromDisk(): boolean {
  return false;
}

// --- ONE-TIME PASSWORD HASH MIGRATION & NON-DESTRUCTIVE SEEDING ON SERVER START ---
function runPasswordMigration(): boolean {
  let modified = false;

  const isBcrypt = (str: string) => /^\$2[aby]\$/.test(str);

  // Migrate Admins (preserve existing mustChangePassword flag when already boolean)
  const admins = store.keys['ota_admins'];
  if (admins) {
    const adminList = Array.isArray(admins) ? admins : Object.values(admins);
    adminList.forEach((admin: any) => {
      if (!admin) return;
      if (typeof admin.mustChangePassword !== 'boolean') {
        admin.mustChangePassword = false;
        modified = true;
      }
      if (admin.password && !isBcrypt(admin.password)) {
        admin.password = bcrypt.hashSync(admin.password, 10);
        modified = true;
      }
    });
  }

  // Migrate Teachers (preserve existing mustChangePassword flag when already boolean)
  const teachers = store.keys['ota_teachers_v3'];
  if (teachers) {
    const teacherList = Array.isArray(teachers) ? teachers : Object.values(teachers);
    teacherList.forEach((teacher: any) => {
      if (!teacher) return;
      if (typeof teacher.mustChangePassword !== 'boolean') {
        teacher.mustChangePassword = false;
        modified = true;
      }
      if (teacher.password && !isBcrypt(teacher.password)) {
        teacher.password = bcrypt.hashSync(teacher.password, 10);
        modified = true;
      }
    });
  }

  if (!store.keys['ota_admins']) {
    store.keys['ota_admins'] = [];
  }

  if (modified) {
    console.log('[Auth Security] Migrated stored plain-text passwords.');
  }
  return modified;
}

function isSyntheticTestTeacher(record: any): boolean {
  return isMarkedTestRecord(record);
}

function seedDefaultStoreData(): { modified: boolean; seededKeys: string[] } {
  let modified = false;
  const seededKeys: string[] = [];

  // 0. Ensure Schools - ONLY OTA Total Academy by default, NO mock or false schools!
  const defaultSchools = [
    {
      id: 'ota_total_academy',
      name: 'OTA Total Academy',
      shortName: 'OTA Total',
      code: 'OTA',
      motto: 'Strictly for the Serious Minded Academics',
      themeColor: '#2563eb',
      address: 'Academic City Campus, Knowledge Avenue',
      isOta: true,
      isDefault: true,
      createdAt: 1700000000000
    }
  ];

  if (!store.keys['ota_schools_v1'] || (Array.isArray(store.keys['ota_schools_v1']) && store.keys['ota_schools_v1'].length === 0) || Object.keys(store.keys['ota_schools_v1']).length === 0) {
    store.keys['ota_schools_v1'] = defaultSchools;
    modified = true;
    seededKeys.push('ota_schools_v1');
  } else {
    const rawSchools = Array.isArray(store.keys['ota_schools_v1']) ? store.keys['ota_schools_v1'] : Object.values(store.keys['ota_schools_v1']);
    const validSchools = rawSchools.filter((s: any) => s && typeof s === 'object' && s.id && s.name);
    if (!validSchools.some((s: any) => s && s.id === 'ota_total_academy')) {
      validSchools.unshift(defaultSchools[0]);
      modified = true;
      seededKeys.push('ota_schools_v1');
    }
    if (validSchools.length !== rawSchools.length || !Array.isArray(store.keys['ota_schools_v1'])) {
      store.keys['ota_schools_v1'] = validSchools;
      modified = true;
      seededKeys.push('ota_schools_v1');
    }
  }

  // 1. Admins: never seed default credentials; when empty, First-Run Setup creates the initial administrator.
  if (!store.keys['ota_admins']) {
    store.keys['ota_admins'] = [];
  } else {
    const adminList = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins']);
    adminList.forEach((a: any) => {
      if (!a) return;
      if (DEVELOPER_EMAIL && (a.username === 'admin' || a.id === 'admin1')) {
        if (typeof a.adminEmail === 'string' && a.adminEmail.trim().toLowerCase() === DEVELOPER_EMAIL) {
          a.adminEmail = '';
          modified = true;
        }
      }
      const existingCode = a.recoveryCode || serverVault[a.id]?.recoveryCode;
      if (!existingCode) {
        a.recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
        upsertServerVaultEntry(a, 'ADMIN');
        modified = true;
      } else if (!a.recoveryCode) {
        a.recoveryCode = existingCode;
      }
    });
    store.keys['ota_admins'] = adminList;
  }

  // 2. Ensure Classes
  if (!store.keys['ota_classes'] || (Array.isArray(store.keys['ota_classes']) && store.keys['ota_classes'].length === 0) || Object.keys(store.keys['ota_classes']).length === 0) {
    store.keys['ota_classes'] = [...ALL_CLASSES];
    modified = true;
    seededKeys.push('ota_classes');
  } else if (!Array.isArray(store.keys['ota_classes'])) {
    store.keys['ota_classes'] = Object.values(store.keys['ota_classes']);
    modified = true;
    seededKeys.push('ota_classes');
  }

  // 3. Ensure Subjects ONLY when completely uninitialized; never re-insert admin-deleted subjects
  if (!store.keys['ota_subjects_v2'] || (Array.isArray(store.keys['ota_subjects_v2']) && store.keys['ota_subjects_v2'].length === 0) || Object.keys(store.keys['ota_subjects_v2']).length === 0) {
    store.keys['ota_subjects_v2'] = [...ALL_SUBJECTS];
    modified = true;
    seededKeys.push('ota_subjects_v2');
  } else {
    let currentSubs = Array.isArray(store.keys['ota_subjects_v2']) ? store.keys['ota_subjects_v2'] : Object.values(store.keys['ota_subjects_v2']);
    // Strictly exclude obsolete eco_sci and yor_sci invalid IDs without restoring deleted catalog subjects (including yor_bc)
    const cleanSubs = currentSubs.filter((s: any) => s && s.id !== 'eco_sci' && s.id !== 'yor_sci');
    if (cleanSubs.length !== currentSubs.length || !Array.isArray(store.keys['ota_subjects_v2'])) {
      store.keys['ota_subjects_v2'] = cleanSubs;
      modified = true;
    }
  }

  // 4. Ensure Rooms
  const defaultRooms = [
    { id: 'rm1', name: 'Science Laboratory 1', capacity: 35, type: 'LAB', description: 'Physics & Chemistry lab with experiment benches' },
    { id: 'rm2', name: 'Computer Science Lab', capacity: 30, type: 'LAB', description: '30 Workstations with ICT facilities' },
    { id: 'rm3', name: 'Main Assembly Hall', capacity: 300, type: 'HALL', description: 'Multipurpose hall for exams & events' },
    { id: 'rm4', name: 'Sports Field', capacity: 200, type: 'FIELD', description: 'Outdoor track and football pitch' },
    { id: 'rm5', name: 'SS3 Science Block', capacity: 40, type: 'CLASSROOM', description: 'Senior Secondary classroom' }
  ];
  if (!store.keys['ota_rooms'] || (Array.isArray(store.keys['ota_rooms']) && store.keys['ota_rooms'].length === 0) || Object.keys(store.keys['ota_rooms']).length === 0) {
    store.keys['ota_rooms'] = defaultRooms;
    modified = true;
    seededKeys.push('ota_rooms');
  } else if (!Array.isArray(store.keys['ota_rooms'])) {
    store.keys['ota_rooms'] = Object.values(store.keys['ota_rooms']);
    modified = true;
    seededKeys.push('ota_rooms');
  }

  // 5. Ensure Teachers - Strictly NO fake or hardcoded teachers!
  if (!store.keys['ota_teachers_v3']) {
    store.keys['ota_teachers_v3'] = [];
    modified = true;
  } else if (!Array.isArray(store.keys['ota_teachers_v3'])) {
    store.keys['ota_teachers_v3'] = Object.values(store.keys['ota_teachers_v3']);
    modified = true;
  }

  // Purge any fake, mock, or automated test teachers
  if (Array.isArray(store.keys['ota_teachers_v3'])) {
    const originalCount = store.keys['ota_teachers_v3'].length;
    store.keys['ota_teachers_v3'] = store.keys['ota_teachers_v3'].filter((t: any) => !isSyntheticTestTeacher(t));
    if (store.keys['ota_teachers_v3'].length !== originalCount) {
      modified = true;
    }
  }

  // Purge any fake, mock, or automated test pending verifications
  if (Array.isArray(store.keys['ota_pending_verifications_v1'])) {
    const originalPending = store.keys['ota_pending_verifications_v1'].length;
    store.keys['ota_pending_verifications_v1'] = store.keys['ota_pending_verifications_v1'].filter((p: any) => !isSyntheticTestTeacher(p));
    if (store.keys['ota_pending_verifications_v1'].length !== originalPending) {
      modified = true;
    }
  }

  // 6. Ensure Settings (non-destructive backfill of missing fields ONLY; never overwrite customized settings)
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
    fridayRelaxation: true
  };
  if (!store.keys['ota_settings_v3'] || typeof store.keys['ota_settings_v3'] !== 'object' || Object.keys(store.keys['ota_settings_v3']).length === 0) {
    store.keys['ota_settings_v3'] = defaultSettings;
    modified = true;
    seededKeys.push('ota_settings_v3');
  } else {
    for (const [sk, sv] of Object.entries(defaultSettings)) {
      if (store.keys['ota_settings_v3'][sk] === undefined) {
        store.keys['ota_settings_v3'][sk] = sv;
        modified = true;
      }
    }
  }

  // 7. Preserve existing timetable slots completely untouched on startup.
  // Any anomalies (orphaned teachers / stream mismatches) are reported safely by the Integrity Monitor.

  // 8. Ensure Timetable metadata exists
  if (!store.keys['ota_timetable_metadata_v1'] || typeof store.keys['ota_timetable_metadata_v1'] !== 'object') {
    const tt = store.keys['ota_timetable_v2'];
    const hasScheduledClasses = !!(tt && typeof tt === 'object' && Object.keys(tt).some(k => k !== '_revisionId'));
    if (!hasScheduledClasses) {
      store.keys['ota_timetable_metadata_v1'] = {
        revisionId: 0,
        publishedAt: 0,
        publishedBy: '',
        status: 'DRAFT'
      };
    } else {
      const existingRev = typeof tt._revisionId === 'number' ? tt._revisionId : 1;
      store.keys['ota_timetable_metadata_v1'] = {
        revisionId: existingRev,
        publishedAt: Date.now(),
        publishedBy: 'System',
        status: 'PUBLISHED'
      };
      if (!tt._revisionId) {
        tt._revisionId = existingRev;
      }
    }
    modified = true;
    seededKeys.push('ota_timetable_metadata_v1');
  }

  if (modified) {
    console.log('[Server Seed] Seeded default baseline store data in memory.');
  }
  return { modified, seededKeys: Array.from(new Set(seededKeys)) };
}

// --- ENCRYPTED SERVER CREDENTIALS VAULT FOR MULTI-CONTAINER AUTHENTICATION ---
// Stable AES-256-GCM vault key derived cleanly without writing local key files to ephemeral disk
function getOrCreateVaultKey(): Buffer {
  if (process.env.CREDENTIAL_VAULT_KEY) {
    const raw = process.env.CREDENTIAL_VAULT_KEY.trim();
    if (raw.length === 64 && /^[0-9a-fA-F]+$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }
    return crypto.createHash('sha256').update(raw).digest();
  }

  const seedMaterial = `${firebaseConfigJson.projectId}:${firebaseConfigJson.firestoreDatabaseId || 'default'}:pentric_vault_v1`;
  return crypto.createHash('sha256').update(seedMaterial).digest();
}

const CREDENTIAL_VAULT_KEY = getOrCreateVaultKey();
interface ServerVaultEntry {
  passwordHash: string;
  role: string;
  email?: string;
  username?: string;
  recoveryCode?: string;
  calendarToken?: string;
}
const serverVault: Record<string, ServerVaultEntry> = {};

function encryptVault(data: any): { iv: string; tag: string; encrypted: string } {
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', CREDENTIAL_VAULT_KEY, iv);
    let enc = cipher.update(JSON.stringify(data), 'utf8', 'hex');
    enc += cipher.final('hex');
    const tag = cipher.getAuthTag().toString('hex');
    return { iv: iv.toString('hex'), tag, encrypted: enc };
  } catch (err) {
    console.error('[Server Vault] Encryption error:', err);
    return { iv: '', tag: '', encrypted: '' };
  }
}

function decryptVault(vaultData: { iv: string; tag: string; encrypted: string }): any {
  try {
    if (!vaultData || !vaultData.iv || !vaultData.tag || !vaultData.encrypted) return {};
    const decipher = crypto.createDecipheriv('aes-256-gcm', CREDENTIAL_VAULT_KEY, Buffer.from(vaultData.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(vaultData.tag, 'hex'));
    let dec = decipher.update(vaultData.encrypted, 'hex', 'utf8');
    dec += decipher.final('utf8');
    return JSON.parse(dec);
  } catch {
    return {};
  }
}

function upsertServerVaultEntry(account: any, role: 'TEACHER' | 'ADMIN') {
  if (!account || !account.id) return;
  const existing = serverVault[account.id];
  const passwordHash = account.password || existing?.passwordHash || '';
  const recoveryCode = account.recoveryCode || existing?.recoveryCode;
  const calendarToken = account.calendarToken || existing?.calendarToken;
  const email = ((account.contactEmail || account.adminEmail || account.email || existing?.email || '') as string).trim().toLowerCase();
  const username = ((account.username || account.name || existing?.username || '') as string).trim().toLowerCase();

  if (!passwordHash && !recoveryCode && !calendarToken) return;

  serverVault[account.id] = {
    passwordHash,
    role,
    email,
    username,
    ...(recoveryCode ? { recoveryCode } : {}),
    ...(calendarToken ? { calendarToken } : {})
  };
}

function rehydrateTeacherRecord(rt: any, localList: any[] = []): any {
  if (!rt || typeof rt !== 'object') return rt;
  const localMatch = localList.find((l: any) => l && (l.id === rt.id || (rt.username && l.username === rt.username)));
  const vault = serverVault[rt.id];
  const merged = { ...rt };
  if (!merged.password) merged.password = localMatch?.password || vault?.passwordHash;
  if (!merged.recoveryCode) merged.recoveryCode = localMatch?.recoveryCode || vault?.recoveryCode;
  if (!merged.calendarToken) merged.calendarToken = localMatch?.calendarToken || vault?.calendarToken;
  return merged;
}

function rehydrateAdminRecord(ra: any, localList: any[] = []): any {
  if (!ra || typeof ra !== 'object') return ra;
  const localMatch = localList.find((l: any) => l && (l.id === ra.id || (ra.username && l.username === ra.username)));
  const vault = serverVault[ra.id];
  const merged = { ...ra };
  if (!merged.password) merged.password = localMatch?.password || vault?.passwordHash;
  if (!merged.recoveryCode && (localMatch?.recoveryCode || vault?.recoveryCode)) {
    merged.recoveryCode = localMatch?.recoveryCode || vault?.recoveryCode;
  }
  return merged;
}

function populateServerVaultFromMemory() {
  const teachers = store.keys['ota_teachers_v3'] || [];
  const tList = Array.isArray(teachers) ? teachers : Object.values(teachers);
  tList.forEach((t: any) => {
    upsertServerVaultEntry(t, 'TEACHER');
  });

  const admins = store.keys['ota_admins'] || [];
  const aList = Array.isArray(admins) ? admins : Object.values(admins);
  aList.forEach((a: any) => {
    upsertServerVaultEntry(a, 'ADMIN');
  });
}
populateServerVaultFromMemory();

// Authoritative sync of Teacher profiles and encrypted credentials vault to Firestore
async function syncTeachersAndVaultToFirestore(teacherList?: any[]): Promise<boolean> {
  try {
    const teachers = teacherList || store.keys['ota_teachers_v3'] || [];
    const list = Array.isArray(teachers) ? teachers : Object.values(teachers);

    list.forEach((t: any) => {
      upsertServerVaultEntry(t, 'TEACHER');
    });

    // Strip secrets from shared teacher profile document in Firestore
    // Preserves email, verification info, and pending status so admin on any device can see & approve
    const firestoreTeachers = list.map((t: any) => {
      if (!t || typeof t !== 'object') return t;
      return sanitizeTeacherRecord(t, false);
    });

    const encryptedVault = encryptVault(serverVault);
    const p1 = syncOtaStoreDocToFirestore('ota_teachers_v3', firestoreTeachers);
    const p2 = syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptedVault);
    const results = await Promise.all([p1, p2]);
    return results[0] && results[1];
  } catch (err) {
    console.warn('[syncTeachersAndVaultToFirestore Notice]', err);
    return false;
  }
}

type StoreHydrationState = 'pending' | 'hydrated' | 'failed_quota' | 'failed_error';
let storeHydrationState: StoreHydrationState = 'pending';
let lastHydrationError = '';

function shouldAllowDirectFirestoreFallbackRead(): boolean {
  if (getFirestoreHealthState().quotaExceeded) return false;
  if (storeHydrationState === 'hydrated' && unsubscribeStoreListener) return false;
  return true;
}

function getDbUnavailableMessage(quotaExceeded: boolean): string {
  return quotaExceeded
    ? 'Database read limit reached for today. Your saved timetables and accounts are safe and will load automatically once the limit resets.'
    : 'Database is temporarily unavailable. Your saved timetables and accounts are safe — please try again shortly.';
}

interface HydrationResult {
  success: boolean;
  hydratedDocIds: Set<string>;
  modified: boolean;
  quotaExceeded?: boolean;
  error?: string;
}

function applyFullFirestoreDocsToStore(storeDocs: any[], schoolDocs?: any[]): { hydratedDocIds: Set<string>; modified: boolean } {
  const hydratedDocIds = new Set<string>();
  let modified = false;

  // First decrypt serverVault if present so teacher/admin secrets can rehydrate immediately
  const vaultDoc = storeDocs.find(d => d.id === 'ota_server_vault_v1');
  if (vaultDoc && vaultDoc.data()?.payload?.encrypted) {
    hydratedDocIds.add('ota_server_vault_v1');
    const decrypted = decryptVault(vaultDoc.data().payload);
    if (decrypted && typeof decrypted === 'object') {
      Object.assign(serverVault, decrypted);
    }
  }

  storeDocs.forEach(docSnap => {
    const key = docSnap.id;
    if (key === 'app_state' || key === 'ota_server_vault_v1' || key.startsWith('ota_backup_chunk_')) return;
    const data = docSnap.data();
    if (!data || data.payload === undefined) return;
    hydratedDocIds.add(key);

    if (key === 'ota_developer_auth_v1') {
      const p = data.payload;
      if (p && typeof p === 'object' && typeof p.passwordHash === 'string' && p.passwordHash.length > 0) {
        storedDeveloperAuth = {
          username: typeof p.username === 'string' && p.username.trim() ? p.username.trim() : DEFAULT_DEVELOPER_ADMIN_USERNAME,
          passwordHash: p.passwordHash,
          claimedAt: Number(p.claimedAt) || Date.now(),
          updatedAt: Number(p.updatedAt) || Date.now(),
        };
      }
      return;
    }

    if (key === 'ota_pending_verifications_v1') {
      if (Array.isArray(data.payload)) {
        const now = Date.now();
        data.payload.forEach((item: any) => {
          if (item && item.email && item.expiresAt > now) {
            pendingEmailVerifications.set(item.email, item);
          }
        });
      }
      return;
    }

    if (key === 'ota_pending_password_resets_v1') {
      if (Array.isArray(data.payload)) {
        const now = Date.now();
        data.payload.forEach((item: any) => {
          if (item && item.accountKey && item.codeHash && item.expiresAt > now) {
            pendingPasswordResets.set(item.accountKey, item);
          }
        });
      }
      return;
    }

    if (key === 'ota_teachers_v3') {
      const remoteList = Array.isArray(data.payload) ? data.payload : Object.values(data.payload || {});
      const currentMem = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
      const mergedTeachers: any[] = [];

      remoteList.forEach((rt: any) => {
        if (!rt || !rt.id) return;
        if (isSyntheticTestTeacher(rt)) {
          delete serverVault[rt.id];
          modified = true;
          return;
        }
        mergedTeachers.push(rehydrateTeacherRecord(rt, currentMem));
      });

      store.keys['ota_teachers_v3'] = mergedTeachers;
      modified = true;
      return;
    }

    if (key === 'ota_admins') {
      const remoteList = Array.isArray(data.payload) ? data.payload : Object.values(data.payload || {});
      const currentMem = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'] || {});
      const mergedAdmins: any[] = [];
      let adminEmailCleaned = false;

      remoteList.forEach((ra: any) => {
        if (!ra || !ra.id) return;
        const aCopy = rehydrateAdminRecord(ra, currentMem);
        if (DEVELOPER_EMAIL && (aCopy.username === 'admin' || aCopy.id === 'admin1')) {
          if (typeof aCopy.adminEmail === 'string' && aCopy.adminEmail.trim().toLowerCase() === DEVELOPER_EMAIL) {
            aCopy.adminEmail = '';
            adminEmailCleaned = true;
          }
        }
        mergedAdmins.push(aCopy);
      });

      store.keys['ota_admins'] = mergedAdmins;
      if (adminEmailCleaned) {
        syncOtaStoreDocToFirestore('ota_admins', mergedAdmins.map(sanitizeAdminRecord)).catch(() => {});
      }
      modified = true;
      return;
    }

    if (key === 'ota_timetable_metadata_v1') {
      const remoteMeta = data.payload;
      const localMeta = store.keys['ota_timetable_metadata_v1'];
      if (!localMeta || (remoteMeta && remoteMeta.revisionId >= (localMeta.revisionId || 0))) {
        store.keys['ota_timetable_metadata_v1'] = remoteMeta;
        modified = true;
      }
      return;
    }

    if (key === 'ota_timetable_v2') {
      const remoteTimetable = data.payload;
      const localTimetable = store.keys['ota_timetable_v2'];
      const remoteRev = remoteTimetable?._revisionId || 0;
      const localRev = localTimetable?._revisionId || 0;
      if (!localTimetable || remoteRev >= localRev || Object.keys(localTimetable).length === 0) {
        store.keys['ota_timetable_v2'] = remoteTimetable;
        modified = true;
      }
      return;
    }

    if (Array.isArray(data.payload)) {
      store.keys[key] = enforceListRetentionAndBudget(key, data.payload);
    } else {
      store.keys[key] = data.payload;
    }
    modified = true;
  });

  if (Array.isArray(schoolDocs) && schoolDocs.length > 0) {
    hydratedDocIds.add('ota_schools_v1');
    const existingSchools = Array.isArray(store.keys['ota_schools_v1'])
      ? [...store.keys['ota_schools_v1']]
      : Object.values(store.keys['ota_schools_v1'] || {});
    schoolDocs.forEach(sDoc => {
      const sData = sDoc.data();
      if (sData && sData.id && (sData.id === 'ota_total_academy' || String(sData.id).startsWith('sch_'))) {
        const idx = existingSchools.findIndex((x: any) => x && x.id === sData.id);
        if (idx >= 0) existingSchools[idx] = sData;
        else existingSchools.push(sData);
        modified = true;
      }
    });
    store.keys['ota_schools_v1'] = existingSchools;
  }

  if (modified) {
    store.version = Date.now();
    populateServerVaultFromMemory();
  }
  return { hydratedDocIds, modified };
}

async function hydrateStoreFromFirestore(): Promise<HydrationResult> {
  const hydratedDocIds = new Set<string>();
  if (getFirestoreHealthState().quotaExceeded) {
    storeHydrationState = 'failed_quota';
    lastHydrationError = 'Database read limit reached for today.';
    return { success: false, hydratedDocIds, modified: false, quotaExceeded: true, error: lastHydrationError };
  }
  try {
    if (!hasAdminCredentials || !adminDb) {
      throw new Error('Firebase Admin SDK credentials unavailable');
    }
    const fetchAllPromise = Promise.all([
      adminDb.collection('ota_app_store').get(),
      adminDb.collection('schools').get()
    ]);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Firestore reachability timeout')), 10000);
    });
    const [snap, schoolsSnap] = await Promise.race([fetchAllPromise, timeoutPromise]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });
    clearFirestoreQuotaState();
    const applied = applyFullFirestoreDocsToStore(snap.docs, schoolsSnap?.docs || []);
    storeHydrationState = 'hydrated';
    lastHydrationError = '';
    if (applied.modified) {
      console.log('[Server Startup] Successfully hydrated authoritative store from Firebase Firestore!');
    }
    return { success: true, hydratedDocIds: applied.hydratedDocIds, modified: applied.modified };
  } catch (err: any) {
    const quotaExceeded = markFirestoreError(err);
    storeHydrationState = quotaExceeded ? 'failed_quota' : 'failed_error';
    lastHydrationError = err?.message || String(err);
    console.warn('[Server Startup] Firestore hydration notice:', lastHydrationError);
    return { success: false, hydratedDocIds, modified: false, quotaExceeded, error: lastHydrationError };
  }
}

// (hydration helper logic moved above)

// Data Sanitization & Public vs Authorized Key Projections
function sanitizeTeacherRecord(teacher: any, isPublic: boolean = false) {
  if (!teacher || typeof teacher !== 'object') return teacher;
  const { password, recoveryCode, calendarToken, ...safeTeacher } = teacher;
  if (isPublic) {
    delete safeTeacher.contactEmail;
    delete safeTeacher.contactPhone;
    delete safeTeacher.rejectionReason;
  }
  return safeTeacher;
}

function sanitizeAdminRecord(admin: any) {
  if (!admin || typeof admin !== 'object') return admin;
  const { password, recoveryCode, ...safeAdmin } = admin;
  return safeAdmin;
}

const INTERNAL_SERVER_ONLY_KEYS = new Set([
  'app_state',
  'ota_server_vault_v1',
  'ota_developer_auth_v1',
  'ota_backup_index_v1',
  'ota_recovery_logs_v1',
  'ota_schema_state_v1',
  'ota_migration_history_v1',
  'ota_releases_v1',
  'ota_release_acks_v1',
  'ota_integrity_reports_v1',
  'ota_pending_verifications_v1',
  'ota_pending_password_resets_v1',
]);

function isInternalPreservationOrBackupKey(key: string): boolean {
  return INTERNAL_SERVER_ONLY_KEYS.has(key) || key.startsWith('ota_backup_');
}

const syncErrorsRing: Array<{ timestamp: number; operation: string; error: string }> = [];
function recordSyncError(operation: string, err: any) {
  syncErrorsRing.push({
    timestamp: Date.now(),
    operation,
    error: err?.message || String(err || 'Unknown sync error'),
  });
  if (syncErrorsRing.length > 50) {
    syncErrorsRing.splice(0, syncErrorsRing.length - 50);
  }
}

const LIST_KEYS = [
  'ota_teachers_v3',
  'ota_history_v2',
  'ota_requests_v2',
  'ota_notifications_v2',
  'ota_chat_messages',
  'ota_admins',
  'ota_classes',
  'ota_subjects_v2',
  'ota_rooms',
  'ota_exams',
  'ota_absences_v1',
  'ota_audit_logs_v1',
  'ota_schools_v1',
  'ota_jamb_subjects_v1',
  'ota_jamb_assignments_v1'
];

const PUBLIC_EXPOSED_KEYS = [
  'ota_timetable_v2',
  'ota_timetable_metadata_v1',
  'ota_schools_v1',
  'ota_classes',
  'ota_subjects_v2',
  'ota_rooms',
  'ota_settings_v3',
  'ota_theme',
  'ota_jamb_config_v1',
  'ota_jamb_subjects_v1',
  'ota_jamb_assignments_v1'
];

function sanitizePublicJambConfig(raw: any) {
  const cfg = normalizeJambConfig(raw || DEFAULT_JAMB_CONFIG);
  const { updatedBy: _updatedBy, ...rest } = cfg as any;
  return rest;
}

function sanitizePublicJambSubjects(raw: any) {
  const list = Array.isArray(raw) ? raw : Object.values(raw || {});
  return list
    .map((s: any) => normalizeJambSubject(s))
    .filter((s: any) => Boolean(s))
    .map((s: any) => {
      const { notes: _notes, ...rest } = s;
      return rest;
    });
}

function sanitizePublicJambAssignments(raw: any) {
  const list = Array.isArray(raw) ? raw : Object.values(raw || {});
  return list
    .map((a: any) => normalizeJambAssignment(a))
    .filter((a: any) => Boolean(a))
    .map((a: any) => {
      const { createdBy: _createdBy, notes: _notes, ...rest } = a;
      return rest;
    });
}

function getPublicKeys(): Record<string, any> {
  const publicKeys: Record<string, any> = {};
  for (const k of PUBLIC_EXPOSED_KEYS) {
    if (k === 'ota_jamb_config_v1') {
      publicKeys[k] = sanitizePublicJambConfig(store.keys[k]);
      continue;
    }
    if (k === 'ota_jamb_subjects_v1') {
      publicKeys[k] = sanitizePublicJambSubjects(store.keys[k]);
      continue;
    }
    if (k === 'ota_jamb_assignments_v1') {
      publicKeys[k] = sanitizePublicJambAssignments(store.keys[k]);
      continue;
    }
    if (store.keys[k] !== undefined) {
      publicKeys[k] = store.keys[k];
    } else if (k === 'ota_timetable_v2') {
      publicKeys[k] = null;
    }
  }
  if (store.keys['ota_teachers_v3']) {
    const rawTeachers = Array.isArray(store.keys['ota_teachers_v3'])
      ? store.keys['ota_teachers_v3']
      : Object.values(store.keys['ota_teachers_v3']);
    publicKeys['ota_teachers_v3'] = rawTeachers
      .filter((t: any) => t && t.isApproved !== false && t.approvalStatus !== 'REJECTED')
      .map((t: any) => sanitizeTeacherRecord(t, true));
  }
  return publicKeys;
}

function getSanitizedKeys(role?: string, userId?: string): Record<string, any> {
  if (!role || (role !== 'ADMIN' && role !== 'TEACHER')) {
    return getPublicKeys();
  }

  const sanitized: Record<string, any> = {};
  for (const [k, val] of Object.entries(store.keys)) {
    if (isInternalPreservationOrBackupKey(k)) {
      continue;
    }

    if (k === 'ota_admins') {
      if (role === 'ADMIN') {
        const admins = Array.isArray(val) ? val : Object.values(val || {});
        sanitized[k] = admins.map(sanitizeAdminRecord);
      }
      // Non-admins never receive ota_admins
      continue;
    }

    if (k === 'ota_teachers_v3') {
      const teachers = Array.isArray(val) ? val : Object.values(val || {});
      sanitized[k] = teachers.map((t: any) => sanitizeTeacherRecord(t, role !== 'ADMIN'));
      continue;
    }

    if (k === 'ota_timetable_draft_v1' || k === 'ota_audit_logs_v1' || k === 'ota_history_v2') {
      if (role === 'ADMIN') {
        sanitized[k] = val;
      }
      continue;
    }

    if (k === 'ota_notifications_v2') {
      const notifs = Array.isArray(val) ? val : Object.values(val || {});
      if (role === 'ADMIN') {
        sanitized[k] = notifs;
      } else if (role === 'TEACHER' && userId) {
        sanitized[k] = notifs.filter((n: any) => n && (n.recipientId === 'ALL' || n.recipientId === userId));
      }
      continue;
    }

    if (k === 'ota_jamb_assignments_v1') {
      const rawAssignments = (Array.isArray(val) ? val : Object.values(val || {}))
        .map((a: any) => normalizeJambAssignment(a))
        .filter((a: any) => Boolean(a));
      if (role === 'ADMIN') {
        sanitized[k] = rawAssignments;
      } else if (role === 'TEACHER' && userId) {
        const teachers = Array.isArray(store.keys['ota_teachers_v3'])
          ? store.keys['ota_teachers_v3']
          : Object.values(store.keys['ota_teachers_v3'] || {});
        const teacherObj = teachers.find((t: any) => t && t.id === userId) || { id: userId };
        const config = normalizeJambConfig(store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG);
        sanitized[k] = filterJambAssignmentsForTeacher({
          teacher: teacherObj,
          config,
          assignments: rawAssignments,
          regularGrid: store.keys['ota_timetable_v2']
        });
      }
      continue;
    }

    if (LIST_KEYS.includes(k)) {
      if (Array.isArray(val)) {
        sanitized[k] = val.filter((item: any) => item !== null && item !== undefined);
      } else if (val && typeof val === 'object') {
        sanitized[k] = Object.values(val).filter((item: any) => item !== null && item !== undefined);
      } else {
        sanitized[k] = [];
      }
    } else {
      sanitized[k] = val;
    }
  }
  if (sanitized['ota_timetable_v2'] === undefined) {
    sanitized['ota_timetable_v2'] = null;
  }
  if (role === 'ADMIN' && sanitized['ota_timetable_draft_v1'] === undefined) {
    sanitized['ota_timetable_draft_v1'] = null;
  }
  return sanitized;
}

function filterPayloadForRole(payload: any, role: string, userId?: string): any {
  if (role === 'ADMIN') {
    const copy = { ...payload };
    if (copy.key && isInternalPreservationOrBackupKey(copy.key)) {
      return null;
    }
    if (copy.key === 'ota_teachers_v3' && copy.data) {
      copy.data = sanitizeTeacherRecord(copy.data, false);
    }
    if (copy.changedKeys) {
      const filtered: Record<string, any> = {};
      for (const [k, v] of Object.entries(copy.changedKeys)) {
        if (isInternalPreservationOrBackupKey(k)) {
          continue;
        }
        if (k === 'ota_admins') {
          const list = Array.isArray(v) ? v : Object.values(v || {});
          filtered[k] = list.map(sanitizeAdminRecord);
        } else if (k === 'ota_teachers_v3') {
          const list = Array.isArray(v) ? v : Object.values(v || {});
          filtered[k] = list.map((t: any) => sanitizeTeacherRecord(t, false));
        } else {
          filtered[k] = v;
        }
      }
      if (Object.keys(filtered).length === 0) return null;
      copy.changedKeys = filtered;
    }
    if (copy.keys) {
      copy.keys = getSanitizedKeys('ADMIN');
    }
    return copy;
  }

  const isTeacher = role === 'TEACHER';
  const copy = { ...payload };
  if (copy.key && isInternalPreservationOrBackupKey(copy.key)) {
    return null;
  }
  if (copy.key === 'ota_teachers_v3' && copy.data) {
    copy.data = sanitizeTeacherRecord(copy.data, !isTeacher);
  }
  if (copy.keys) {
    copy.keys = getSanitizedKeys(role, userId);
  }
  if (copy.changedKeys) {
    const filtered: Record<string, any> = {};
    for (const [k, v] of Object.entries(copy.changedKeys)) {
      if (isInternalPreservationOrBackupKey(k) || k === 'ota_admins' || k === 'ota_audit_logs_v1' || k === 'ota_timetable_draft_v1' || k === 'ota_history_v2') {
        continue;
      }
      if (k === 'ota_teachers_v3') {
        const list = Array.isArray(v) ? v : Object.values(v || {});
        filtered[k] = list
          .filter((t: any) => t && (isTeacher || (t.isApproved !== false && t.approvalStatus !== 'REJECTED')))
          .map((t: any) => sanitizeTeacherRecord(t, !isTeacher));
      } else if (k === 'ota_notifications_v2') {
        if (isTeacher && userId) {
          const list = Array.isArray(v) ? v : Object.values(v || {});
          filtered[k] = list.filter((n: any) => n && (n.recipientId === 'ALL' || n.recipientId === userId));
        }
      } else if (k === 'ota_jamb_config_v1') {
        filtered[k] = isTeacher ? v : sanitizePublicJambConfig(v);
      } else if (k === 'ota_jamb_subjects_v1') {
        filtered[k] = isTeacher ? v : sanitizePublicJambSubjects(v);
      } else if (k === 'ota_jamb_assignments_v1') {
        if (isTeacher && userId) {
          const rawAssignments = (Array.isArray(v) ? v : Object.values(v || {}))
            .map((a: any) => normalizeJambAssignment(a))
            .filter((a: any) => Boolean(a));
          const teachers = Array.isArray(store.keys['ota_teachers_v3'])
            ? store.keys['ota_teachers_v3']
            : Object.values(store.keys['ota_teachers_v3'] || {});
          const teacherObj = teachers.find((t: any) => t && t.id === userId) || { id: userId };
          const config = normalizeJambConfig(store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG);
          filtered[k] = filterJambAssignmentsForTeacher({
            teacher: teacherObj,
            config,
            assignments: rawAssignments,
            regularGrid: store.keys['ota_timetable_v2']
          });
        } else {
          filtered[k] = sanitizePublicJambAssignments(v);
        }
      } else if (PUBLIC_EXPOSED_KEYS.includes(k) || isTeacher) {
        filtered[k] = v;
      }
    }
    if (Object.keys(filtered).length === 0) return null;
    copy.changedKeys = filtered;
  }
  return copy;
}

// SSE Clients Registry
interface SSEClient {
  id: string;
  res: express.Response;
  role: 'PUBLIC' | 'TEACHER' | 'ADMIN';
  userId?: string;
}

let sseClients: SSEClient[] = [];

function broadcastToClients(event: string, payload: any) {
  for (let i = sseClients.length - 1; i >= 0; i--) {
    const client = sseClients[i];
    try {
      const clientPayload = filterPayloadForRole(payload, client.role, client.userId);
      if (!clientPayload) continue;
      client.res.write(`event: ${event}\ndata: ${JSON.stringify(clientPayload)}\n\n`);
      if (typeof (client.res as any).flush === 'function') {
        (client.res as any).flush();
      }
    } catch (err) {
      sseClients.splice(i, 1);
    }
  }
}

// Keep-alive heartbeat every 15s
const sseHeartbeatTimer = setInterval(() => {
  broadcastToClients('ping', { time: Date.now() });
}, 15000);
sseHeartbeatTimer.unref();

// Periodic background cleanup (every 15 mins) so expired OTPs & rate-limit entries never accumulate over years
const maintenanceTimer = setInterval(() => {
  const now = Date.now();
  pruneExpiredOtpMaps(now);
  for (const [k, v] of loginRateLimits.entries()) {
    if (v.lockedUntil <= now && now - v.firstAttemptAt > 60000) {
      loginRateLimits.delete(k);
    }
  }
}, 15 * 60 * 1000);
maintenanceTimer.unref();

// --- AUTHENTICATION & SECURITY ENDPOINTS ---

// Server-side login verification with bcrypt & JWT
// Active single admin session memory lock (45s window)
interface ActiveAdminSession {
  adminId: string;
  username: string;
  sessionToken: string;
  lastActive: number;
}
let activeAdminSession: ActiveAdminSession | null = null;

app.post('/api/auth/admin-heartbeat', requireAdmin, (req, res) => {
  const caller = (req as any).user;
  const adminId = String(req.body?.adminId || caller.id || '').trim();
  if (!adminId) return res.status(400).json({ success: false, error: 'adminId required' });
  if (caller.id !== adminId) {
    return res.status(403).json({ success: false, error: 'Forbidden: Cannot heartbeat for another administrator.' });
  }
  const NOW = Date.now();

  if (!activeAdminSession || (NOW - activeAdminSession.lastActive > 20000)) {
    activeAdminSession = {
      adminId: caller.id,
      username: caller.username || 'Administrator',
      sessionToken: caller.sessionToken || crypto.randomUUID(),
      lastActive: NOW
    };
    return res.json({ success: true, active: true });
  }

  if (activeAdminSession.adminId === caller.id) {
    activeAdminSession.lastActive = NOW;
    return res.json({ success: true, active: true });
  }

  return res.json({ success: false, active: false, currentAdmin: activeAdminSession.username });
});

app.post('/api/auth/admin-logout', requireAdmin, (req, res) => {
  const caller = (req as any).user;
  const adminId = String(req.body?.adminId || caller.id || '').trim();
  if (caller.id !== adminId) {
    return res.status(403).json({ success: false, error: 'Forbidden: Cannot log out another administrator.' });
  }
  if (activeAdminSession && activeAdminSession.adminId === caller.id) {
    activeAdminSession = null;
  }
  return res.json({ success: true });
});

// One-Time First-Run Administrator Setup (only available when Firestore confirms zero admins exist)
app.get('/api/auth/setup-status', async (_req, res) => {
  const adminsObj = store.keys['ota_admins'] || [];
  const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  if (adminList.length > 0) {
    return res.json({
      success: true,
      needsInitialSetup: false,
      dbUnavailable: false,
    });
  }

  const fsHealth = getFirestoreHealthState();
  if (fsHealth.quotaExceeded || storeHydrationState !== 'hydrated') {
    const quotaExceeded = fsHealth.quotaExceeded || storeHydrationState === 'failed_quota';
    return res.json({
      success: true,
      needsInitialSetup: false,
      dbUnavailable: true,
      quotaExceeded,
      message: getDbUnavailableMessage(quotaExceeded),
    });
  }

  // Double-check directly against Firestore before ever showing First-Run Setup
  const remoteCheck = await getOtaStoreDocWithStatus('ota_admins');
  if (!remoteCheck.ok) {
    const quotaExceeded = !!remoteCheck.quotaExceeded;
    return res.json({
      success: true,
      needsInitialSetup: false,
      dbUnavailable: true,
      quotaExceeded,
      message: getDbUnavailableMessage(quotaExceeded),
    });
  }
  if (Array.isArray(remoteCheck.data) && remoteCheck.data.length > 0) {
    store.keys['ota_admins'] = remoteCheck.data.map((ra: any) => rehydrateAdminRecord(ra, []));
    return res.json({
      success: true,
      needsInitialSetup: false,
      dbUnavailable: false,
    });
  }

  return res.json({
    success: true,
    needsInitialSetup: true,
    dbUnavailable: false,
  });
});

app.post('/api/auth/first-run-setup', async (req, res) => {
  const ipKey = getClientIp(req);
  const rateLimit = checkLoginRateLimit(`setup_${ipKey}`);
  if (!rateLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many setup attempts. Please wait a minute and try again.' });
  }

  const fsHealth = getFirestoreHealthState();
  if (fsHealth.quotaExceeded || storeHydrationState !== 'hydrated') {
    const quotaExceeded = fsHealth.quotaExceeded || storeHydrationState === 'failed_quota';
    return res.status(503).json({
      success: false,
      code: 'AUTH_DATA_UNAVAILABLE',
      quotaExceeded,
      error: getDbUnavailableMessage(quotaExceeded),
    });
  }

  const adminsObj = store.keys['ota_admins'] || [];
  let adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  if (adminList.length === 0) {
    const remoteCheck = await getOtaStoreDocWithStatus('ota_admins');
    if (!remoteCheck.ok) {
      const quotaExceeded = !!remoteCheck.quotaExceeded;
      return res.status(503).json({
        success: false,
        code: 'AUTH_DATA_UNAVAILABLE',
        quotaExceeded,
        error: getDbUnavailableMessage(quotaExceeded),
      });
    }
    if (Array.isArray(remoteCheck.data) && remoteCheck.data.length > 0) {
      adminList = remoteCheck.data.map((ra: any) => rehydrateAdminRecord(ra, []));
      store.keys['ota_admins'] = adminList;
    }
  }

  if (adminList.length > 0) {
    return res.status(403).json({ success: false, error: 'Initial administrator setup is already complete.' });
  }

  const { name, username, email, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const cleanName = String(name || 'Super Admin').trim() || 'Super Admin';
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPass = typeof password === 'string' ? password : String(password || '');

  if (!cleanUser || cleanUser.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(cleanUser)) {
    recordLoginFailure(`setup_${ipKey}`);
    return res.status(400).json({ success: false, error: 'Username must be at least 3 valid characters.' });
  }
  if (cleanEmail && !isValidEmailAddress(cleanEmail)) {
    recordLoginFailure(`setup_${ipKey}`);
    return res.status(400).json({ success: false, error: 'Please provide a valid email address.' });
  }
  if (rawPass.length < 8 || ['admin123', 'admin', 'password', '123456', '12345678'].includes(rawPass.toLowerCase())) {
    recordLoginFailure(`setup_${ipKey}`);
    return res.status(400).json({ success: false, error: 'Administrator password must be at least 8 characters and not a common default.' });
  }

  const newAdmin = {
    id: 'adm_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex'),
    username: cleanUser,
    ...(cleanEmail ? { adminEmail: cleanEmail } : {}),
    password: bcrypt.hashSync(rawPass, 10),
    recoveryCode: crypto.randomBytes(4).toString('hex').toUpperCase(),
    name: cleanName,
    tier: 'SUPER_ADMIN',
    role: 'ADMIN',
    mustChangePassword: false,
    registeredAt: Date.now()
  };

  upsertServerVaultEntry(newAdmin, 'ADMIN');
  const sanitized = sanitizeAdminRecord(newAdmin);
  const txAdmins = await updateOtaStoreListInFirestore('ota_admins', (list: any[]) => {
    if (list.length > 0) return list;
    return [sanitized];
  }, { allowEmpty: true });

  if (!txAdmins) {
    delete serverVault[newAdmin.id];
    const quotaExceeded = getFirestoreHealthState().quotaExceeded;
    return res.status(503).json({
      success: false,
      code: 'AUTH_DATA_UNAVAILABLE',
      quotaExceeded,
      error: getDbUnavailableMessage(quotaExceeded),
    });
  }

  if (txAdmins.length > 0 && !txAdmins.some((a: any) => a && a.id === newAdmin.id)) {
    delete serverVault[newAdmin.id];
    return res.status(403).json({ success: false, error: 'An administrator account already exists.' });
  }

  store.keys['ota_admins'] = [newAdmin];
  store.version = Date.now();
  await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {});

  recordLoginSuccess(`setup_${ipKey}`);
  const sessionToken = crypto.randomUUID();
  activeAdminSession = {
    adminId: newAdmin.id,
    username: newAdmin.username,
    sessionToken,
    lastActive: Date.now()
  };
  const token = jwt.sign({ id: newAdmin.id, username: newAdmin.username, role: 'ADMIN', tier: 'SUPER_ADMIN', sessionToken }, JWT_SECRET, { expiresIn: '7d' });
  let customToken: string | undefined;
  try {
    customToken = await adminAuth.createCustomToken(newAdmin.id, { role: 'ADMIN', userId: newAdmin.id, username: newAdmin.username });
  } catch {}

  broadcastToClients('update', {
    version: store.version,
    changedKeys: { ota_admins: [sanitized] }
  });

  return res.json({
    success: true,
    token,
    customToken,
    user: { ...sanitized, role: 'ADMIN', mustChangePassword: false }
  });
});

// One-Time Claim Password route for an existing admin account that genuinely has NO stored password hash yet.
// Strictly fails closed with 403 once any password hash exists in memory or Firestore vault.
app.post('/api/auth/claim-admin-password', async (req, res) => {
  const ipKey = getClientIp(req);
  const rateLimit = checkLoginRateLimit(`claim_admin_${ipKey}`);
  if (!rateLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many attempts. Please wait a minute and try again.' });
  }

  const fsHealth = getFirestoreHealthState();
  if (fsHealth.quotaExceeded || storeHydrationState !== 'hydrated') {
    const quotaExceeded = fsHealth.quotaExceeded || storeHydrationState === 'failed_quota';
    return res.status(503).json({
      success: false,
      code: 'AUTH_DATA_UNAVAILABLE',
      quotaExceeded,
      error: getDbUnavailableMessage(quotaExceeded),
    });
  }

  const { username, newPassword } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const rawPass = typeof newPassword === 'string' ? newPassword : String(newPassword || '');
  if (!cleanUser) {
    return res.status(400).json({ success: false, error: 'Administrator username is required.' });
  }
  if (rawPass.length < 6) {
    return res.status(400).json({ success: false, error: 'Password must be at least 6 characters.' });
  }

  // Always verify directly against Firestore vault & admins before allowing a one-time claim
  const [remoteAdminsCheck, remoteVaultCheck] = await Promise.all([
    getOtaStoreDocWithStatus('ota_admins'),
    getOtaStoreDocWithStatus('ota_server_vault_v1'),
  ]);
  if (!remoteAdminsCheck.ok || !remoteVaultCheck.ok) {
    const quotaExceeded = Boolean(remoteAdminsCheck.quotaExceeded || remoteVaultCheck.quotaExceeded);
    return res.status(503).json({
      success: false,
      code: 'AUTH_DATA_UNAVAILABLE',
      quotaExceeded,
      error: getDbUnavailableMessage(quotaExceeded),
    });
  }

  if (remoteVaultCheck.data?.encrypted) {
    const decrypted = decryptVault(remoteVaultCheck.data);
    if (decrypted && typeof decrypted === 'object') {
      Object.assign(serverVault, decrypted);
    }
  }

  const memAdmins: any[] = Array.isArray(store.keys['ota_admins'])
    ? [...store.keys['ota_admins']]
    : Object.values(store.keys['ota_admins'] || {});
  const remoteAdmins: any[] = Array.isArray(remoteAdminsCheck.data)
    ? remoteAdminsCheck.data
    : Object.values(remoteAdminsCheck.data || {});

  const mergedAdmins: any[] = remoteAdmins.length > 0
    ? remoteAdmins.map((ra: any) => rehydrateAdminRecord(ra, memAdmins))
    : memAdmins;

  const targetIdx = mergedAdmins.findIndex((a: any) => {
    if (!a) return false;
    const uName = (a.username || '').trim().toLowerCase();
    const aEmail = (a.adminEmail || a.email || a.contactEmail || '').trim().toLowerCase();
    return uName === cleanUser || (cleanUser.includes('@') && aEmail === cleanUser);
  });

  if (targetIdx < 0) {
    recordLoginFailure(`claim_admin_${ipKey}`);
    return res.status(404).json({ success: false, error: 'Administrator account not found.' });
  }

  const targetAdmin = mergedAdmins[targetIdx];
  const existingHash = targetAdmin.password || serverVault[targetAdmin.id]?.passwordHash;
  if (existingHash) {
    recordLoginFailure(`claim_admin_${ipKey}`);
    return res.status(403).json({
      success: false,
      error: 'This account already has a password set. Sign in normally or use Forgot Password.'
    });
  }

  // Claim & lock the account permanently with bcrypt hash
  targetAdmin.password = bcrypt.hashSync(rawPass, 10);
  targetAdmin.mustChangePassword = false;
  targetAdmin.updatedAt = Date.now();
  mergedAdmins[targetIdx] = targetAdmin;
  store.keys['ota_admins'] = mergedAdmins;
  store.version = Date.now();
  upsertServerVaultEntry(targetAdmin, 'ADMIN');
  saveStoreToDisk();

  const sanitizedAdmins = mergedAdmins.map(sanitizeAdminRecord);
  await Promise.all([
    syncOtaStoreDocToFirestore('ota_admins', sanitizedAdmins),
    syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)),
  ]);

  recordLoginSuccess(`claim_admin_${ipKey}`);
  const sessionToken = crypto.randomUUID();
  activeAdminSession = {
    adminId: targetAdmin.id,
    username: targetAdmin.username || targetAdmin.name,
    sessionToken,
    lastActive: Date.now()
  };

  const { password: _p, ...safeAdmin } = targetAdmin;
  const userPayload = { ...safeAdmin, role: 'ADMIN', mustChangePassword: false };
  const token = jwt.sign(
    { id: targetAdmin.id, username: targetAdmin.username || targetAdmin.name, role: 'ADMIN', sessionToken },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
  let customToken: string | undefined;
  try {
    customToken = await adminAuth.createCustomToken(targetAdmin.id, {
      role: 'ADMIN',
      userId: targetAdmin.id,
      username: targetAdmin.username || targetAdmin.name
    });
  } catch {}

  broadcastToClients('update', {
    version: store.version,
    changedKeys: { ota_admins: sanitizedAdmins }
  });

  return res.json({
    success: true,
    token,
    customToken,
    role: 'ADMIN',
    user: userPayload,
    mustChangePassword: false
  });
});

// Rate limiting map for login attempts: 5 failed attempts locks for 60 seconds
interface LoginRateLimitEntry {
  attempts: number;
  firstAttemptAt: number;
  lockedUntil: number;
}
const loginRateLimits = new Map<string, LoginRateLimitEntry>();

function checkLoginRateLimit(key: string): { allowed: boolean; remainingLockMs?: number } {
  const now = Date.now();
  const entry = loginRateLimits.get(key);
  if (!entry) return { allowed: true };

  if (entry.lockedUntil > now) {
    return { allowed: false, remainingLockMs: entry.lockedUntil - now };
  }

  // Sliding window of 60 seconds
  if (now - entry.firstAttemptAt > 60000) {
    loginRateLimits.delete(key);
    return { allowed: true };
  }

  if (entry.attempts >= 5) {
    entry.lockedUntil = now + 60000;
    return { allowed: false, remainingLockMs: 60000 };
  }

  return { allowed: true };
}

function recordLoginFailure(key: string) {
  const now = Date.now();
  if (loginRateLimits.size > 2000) {
    for (const [k, v] of loginRateLimits.entries()) {
      if (v.lockedUntil <= now && now - v.firstAttemptAt > 60000) {
        loginRateLimits.delete(k);
      }
    }
    if (loginRateLimits.size > 5000) {
      loginRateLimits.clear();
    }
  }
  const entry = loginRateLimits.get(key);
  if (!entry || (now - entry.firstAttemptAt > 60000)) {
    loginRateLimits.set(key, { attempts: 1, firstAttemptAt: now, lockedUntil: 0 });
  } else {
    entry.attempts++;
    if (entry.attempts >= 5) {
      entry.lockedUntil = now + 60000;
    }
  }
}

function recordLoginSuccess(key: string) {
  loginRateLimits.delete(key);
}

let timetableWriteChain: Promise<any> = Promise.resolve();
function enqueueTimetableOperation<R>(fn: () => Promise<R>): Promise<R> {
  const next = timetableWriteChain.then(fn, fn);
  timetableWriteChain = next.then(() => undefined, () => undefined);
  return next;
}

/**
 * Automatically binds a teacher to matching unassigned slots (or parallel split slots)
 * on the active published timetable (and active draft, if any) without regenerating a batch.
 * Serialized through enqueueTimetableOperation so concurrent teacher updates never clobber each other.
 */
async function autoBindTeacherToActiveTimetables(
  teacher: any,
  options?: {
    unbindRemovedSlots?: boolean;
    requireNonEmptyClasses?: boolean;
    allTeachers?: any[];
  }
): Promise<{
  publishedBoundCount: number;
  draftBoundCount: number;
  totalBoundCount: number;
  publishedUnboundCount: number;
  draftUnboundCount: number;
  totalUnboundCount: number;
  changedKeys: Record<string, any>;
}> {
  if (!teacher || !teacher.id) {
    return {
      publishedBoundCount: 0,
      draftBoundCount: 0,
      totalBoundCount: 0,
      publishedUnboundCount: 0,
      draftUnboundCount: 0,
      totalUnboundCount: 0,
      changedKeys: {}
    };
  }

  const unbindRemovedSlots = options?.unbindRemovedSlots ?? false;
  const requireNonEmptyClasses = options?.requireNonEmptyClasses ?? true;
  const rawTeachers = options?.allTeachers ?? store.keys['ota_teachers_v3'];
  const allTeachers = Array.isArray(rawTeachers) ? rawTeachers : Object.values(rawTeachers || {});

  return enqueueTimetableOperation(async () => {
    const changedKeys: Record<string, any> = {};
    let publishedBoundCount = 0;
    let draftBoundCount = 0;
    let publishedUnboundCount = 0;
    let draftUnboundCount = 0;

    const subjects = Array.isArray(store.keys['ota_subjects_v2'])
      ? store.keys['ota_subjects_v2']
      : Object.values(store.keys['ota_subjects_v2'] || ALL_SUBJECTS);
    const classes = Array.isArray(store.keys['ota_classes'])
      ? store.keys['ota_classes']
      : Object.values(store.keys['ota_classes'] || ALL_CLASSES);

    const pubGrid = store.keys['ota_timetable_v2'];
    if (pubGrid && typeof pubGrid === 'object' && Object.keys(pubGrid).length > 0) {
      const resPub = bindTeacherToTimetableGrid({
        teacher,
        grid: pubGrid,
        subjects: subjects as any[],
        classes: classes as any[],
        unbindRemovedSlots,
        requireNonEmptyClasses,
        allTeachers
      });
      if (resPub.updated && (resPub.boundSlotsCount > 0 || resPub.unboundSlotsCount > 0)) {
        store.keys['ota_timetable_v2'] = resPub.grid;
        publishedBoundCount = resPub.boundSlotsCount;
        publishedUnboundCount = resPub.unboundSlotsCount;
        changedKeys['ota_timetable_v2'] = resPub.grid;
        try {
          await syncOtaStoreDocToFirestore('ota_timetable_v2', resPub.grid);
        } catch (err) {
          console.warn('[AutoBind] Failed syncing published timetable to Firestore:', err);
        }
      }
    }

    const draftGrid = store.keys['ota_timetable_draft_v1'];
    if (draftGrid && typeof draftGrid === 'object' && Object.keys(draftGrid).length > 0) {
      const resDraft = bindTeacherToTimetableGrid({
        teacher,
        grid: draftGrid,
        subjects: subjects as any[],
        classes: classes as any[],
        unbindRemovedSlots,
        requireNonEmptyClasses,
        allTeachers
      });
      if (resDraft.updated && (resDraft.boundSlotsCount > 0 || resDraft.unboundSlotsCount > 0)) {
        store.keys['ota_timetable_draft_v1'] = resDraft.grid;
        draftBoundCount = resDraft.boundSlotsCount;
        draftUnboundCount = resDraft.unboundSlotsCount;
        changedKeys['ota_timetable_draft_v1'] = resDraft.grid;
        try {
          await syncOtaStoreDocToFirestore('ota_timetable_draft_v1', resDraft.grid);
        } catch (err) {
          console.warn('[AutoBind] Failed syncing draft timetable to Firestore:', err);
        }
      }
    }

    return {
      publishedBoundCount,
      draftBoundCount,
      totalBoundCount: publishedBoundCount + draftBoundCount,
      publishedUnboundCount,
      draftUnboundCount,
      totalUnboundCount: publishedUnboundCount + draftUnboundCount,
      changedKeys
    };
  });
}

async function reconcileStaleTeacherBindingsOnStartup(): Promise<void> {
  return enqueueTimetableOperation(async () => {
    const rawTeachers = store.keys['ota_teachers_v3'];
    const allTeachers: any[] = Array.isArray(rawTeachers) ? rawTeachers : Object.values(rawTeachers || {});
    if (allTeachers.length === 0) return;

    const subjects = Array.isArray(store.keys['ota_subjects_v2'])
      ? store.keys['ota_subjects_v2']
      : Object.values(store.keys['ota_subjects_v2'] || ALL_SUBJECTS);
    const classes = Array.isArray(store.keys['ota_classes'])
      ? store.keys['ota_classes']
      : Object.values(store.keys['ota_classes'] || ALL_CLASSES);

    const eligibleTeachers = allTeachers.filter(
      (t: any) =>
        t &&
        t.id &&
        t.isCompleted === true &&
        t.isApproved !== false &&
        t.approvalStatus !== 'PENDING' &&
        t.approvalStatus !== 'REJECTED' &&
        t.isDisabled !== true &&
        t.status !== 'DISABLED' &&
        Array.isArray(t.assignedClasses)
    );

    const gridKeys: Array<'ota_timetable_v2' | 'ota_timetable_draft_v1'> = [
      'ota_timetable_v2',
      'ota_timetable_draft_v1'
    ];
    const changedKeys: Record<string, any> = {};
    let totalDetached = 0;

    for (const gKey of gridKeys) {
      let currentGrid = store.keys[gKey];
      if (!currentGrid || typeof currentGrid !== 'object' || Object.keys(currentGrid).length === 0) continue;

      let keyDetached = 0;
      for (const t of eligibleTeachers) {
        const res = unbindStaleTeacherSlotsFromGrid({
          teacher: t,
          grid: currentGrid,
          subjects: subjects as any[],
          classes: classes as any[],
          allTeachers,
          requireNonEmptyClasses: true
        });
        if (res.updated && res.unboundSlotsCount > 0) {
          currentGrid = res.grid;
          keyDetached += res.unboundSlotsCount;
        }
      }

      if (keyDetached > 0) {
        store.keys[gKey] = currentGrid;
        changedKeys[gKey] = currentGrid;
        totalDetached += keyDetached;
        try {
          await syncOtaStoreDocToFirestore(gKey, currentGrid);
        } catch (err) {
          console.warn(`[AutoBind] Startup reconcile failed syncing ${gKey} to Firestore:`, err);
        }
      }
    }

    if (totalDetached > 0) {
      store.version = Date.now();
      console.log(`[AutoBind] Reconciled and detached ${totalDetached} stale teacher slot binding(s) on startup.`);
      broadcastToClients('update', { version: store.version, changedKeys });
    }
  });
}

app.post('/api/auth/login', async (req, res) => {
  const { username, password, role } = req.body;

  if (!username || typeof password === 'undefined') {
    return res.status(400).json({ success: false, error: 'Username and password are required' });
  }

  const cleanUser = String(username).trim().toLowerCase();
  const rawPass = typeof password === 'string' ? password : String(password);

  const ipKey = (req.headers['x-forwarded-for'] as string || req.socket.remoteAddress || 'ip').split(',')[0].trim();
  const rateLimitKey = `${ipKey}_${cleanUser}`;
  const rateLimit = checkLoginRateLimit(rateLimitKey);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      success: false,
      code: 'RATE_LIMITED',
      error: 'Too many attempts. Please wait before trying again.'
    });
  }

  if (!store || !store.keys) {
    return res.status(503).json({
      success: false,
      code: 'AUTH_DATA_UNAVAILABLE',
      error: 'Authentication service is temporarily unavailable. Please try again.'
    });
  }

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanUser);

  const checkPasswordMatch = (candidate: string, stored: string): boolean => {
    if (!stored) return false;
    if (/^\$2[aby]\$/.test(stored)) {
      try {
        if (bcrypt.compareSync(candidate, stored)) return true;
        // Backward compatibility for legacy accounts created under previous trimming bug
        if (candidate !== candidate.trim() && bcrypt.compareSync(candidate.trim(), stored)) {
          return true;
        }
        return false;
      } catch (e) {
        return false;
      }
    }
    if (candidate === stored) return true;
    if (candidate !== candidate.trim() && candidate.trim() === stored) return true;
    return false;
  };

  let customTokenErrorMsg: string | undefined;
  const getCustomFirebaseToken = async (userId: string, userRole: string, uname: string) => {
    try {
      customTokenErrorMsg = undefined;
      return await adminAuth.createCustomToken(userId, { role: userRole, userId, username: uname });
    } catch (err: any) {
      customTokenErrorMsg = err?.message || String(err);
      return undefined;
    }
  };

  // 1. Search in Admins
  const adminsObj = store.keys['ota_admins'] || {};
  const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);

  let matchedAdmin = adminList.find((a: any) => {
    if (!a) return false;
    const uName = (a.username || '').trim().toLowerCase();
    const aEmail = (a.adminEmail || a.email || a.contactEmail || '').trim().toLowerCase();
    if (isEmail) {
      return aEmail === cleanUser;
    }
    return uName === cleanUser;
  });

  // 2. Search in Teachers
  const teachersObj = store.keys['ota_teachers_v3'] || {};
  let teacherList: any[] = Array.isArray(teachersObj) ? [...teachersObj] : Object.values(teachersObj);

  let matchedTeacher = teacherList.find((t: any) => {
    if (!t) return false;
    const uName = (t.username || '').trim().toLowerCase();
    const email = (t.contactEmail || t.email || '').trim().toLowerCase();
    if (isEmail) {
      return email === cleanUser;
    }
    return uName === cleanUser;
  });

  // Cross-container self-healing: Check disk and Firestore for cross-instance consistency
  if (!matchedAdmin && !matchedTeacher) {
    if (checkAndSyncFromDisk()) {
      const refreshedAdmins = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'] || {});
      matchedAdmin = refreshedAdmins.find((a: any) => {
        if (!a) return false;
        const uName = (a.username || '').trim().toLowerCase();
        const aEmail = (a.adminEmail || a.email || a.contactEmail || '').trim().toLowerCase();
        return isEmail ? aEmail === cleanUser : uName === cleanUser;
      });
      const refreshedTeachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
      matchedTeacher = refreshedTeachers.find((t: any) => {
        if (!t) return false;
        const uName = (t.username || '').trim().toLowerCase();
        const email = (t.contactEmail || t.email || '').trim().toLowerCase();
        return isEmail ? email === cleanUser : uName === cleanUser;
      });
      teacherList = refreshedTeachers;
    }
  }

  if (!matchedAdmin && !matchedTeacher && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const [remoteAdminsPayload, remoteTeachersPayload, remoteVaultPayload] = await Promise.all([
        getOtaStoreDocFromFirestore('ota_admins'),
        getOtaStoreDocFromFirestore('ota_teachers_v3'),
        getOtaStoreDocFromFirestore('ota_server_vault_v1')
      ]);

      if (remoteVaultPayload?.encrypted) {
        const decrypted = decryptVault(remoteVaultPayload);
        if (decrypted && typeof decrypted === 'object') {
          Object.assign(serverVault, decrypted);
        }
      }

      if (remoteAdminsPayload) {
        const remoteAdminList = Array.isArray(remoteAdminsPayload) ? remoteAdminsPayload : Object.values(remoteAdminsPayload);
        const mergedAdmins = Array.isArray(store.keys['ota_admins']) ? [...store.keys['ota_admins']] : Object.values(store.keys['ota_admins'] || {});

        remoteAdminList.forEach((ra: any) => {
          if (!ra || !ra.id) return;
          const rehydrated = rehydrateAdminRecord(ra, mergedAdmins);
          const idx = mergedAdmins.findIndex((la: any) => la && (la.id === ra.id || (ra.username && la.username === ra.username)));
          if (idx >= 0) {
            mergedAdmins[idx] = rehydrated;
          } else {
            mergedAdmins.push(rehydrated);
          }
        });

        store.keys['ota_admins'] = mergedAdmins;
        saveStoreToDisk();

        matchedAdmin = mergedAdmins.find((a: any) => {
          if (!a) return false;
          const uName = (a.username || '').trim().toLowerCase();
          const aEmail = (a.adminEmail || a.email || a.contactEmail || '').trim().toLowerCase();
          return isEmail ? aEmail === cleanUser : uName === cleanUser;
        });
      }

      if (remoteTeachersPayload) {
        const remoteTeachers = remoteTeachersPayload;
        const remoteList = Array.isArray(remoteTeachers) ? remoteTeachers : Object.values(remoteTeachers);

        remoteList.forEach((rt: any) => {
          if (!rt || !rt.id) return;
          const rehydrated = rehydrateTeacherRecord(rt, teacherList);
          const idx = teacherList.findIndex((lt: any) => lt && (lt.id === rt.id || lt.username === rt.username));
          if (idx >= 0) {
            teacherList[idx] = rehydrated;
          } else {
            teacherList.push(rehydrated);
          }
        });

        store.keys['ota_teachers_v3'] = teacherList;
        saveStoreToDisk();

        matchedTeacher = teacherList.find((t: any) => {
          if (!t) return false;
          const uName = (t.username || '').trim().toLowerCase();
          const email = (t.contactEmail || t.email || '').trim().toLowerCase();
          if (isEmail) {
            return email === cleanUser;
          }
          return uName === cleanUser;
        });
      }
    } catch (fsErr) {
      console.warn('[Auth Login] Firestore cross-container fallback notice:', fsErr);
    }
  }

  // If no account exists in memory and Firestore is unavailable/quota-limited, report 503 honestly
  if (!matchedAdmin && !matchedTeacher) {
    const fsHealth = getFirestoreHealthState();
    if (fsHealth.quotaExceeded || storeHydrationState !== 'hydrated') {
      const quotaExceeded = fsHealth.quotaExceeded || storeHydrationState === 'failed_quota';
      return res.status(503).json({
        success: false,
        code: 'AUTH_DATA_UNAVAILABLE',
        quotaExceeded,
        error: getDbUnavailableMessage(quotaExceeded),
      });
    }
    recordLoginFailure(rateLimitKey);
    if (isEmail) {
      return res.status(404).json({
        success: false,
        code: 'EMAIL_NOT_FOUND',
        error: 'Email not found.'
      });
    }
    return res.status(404).json({
      success: false,
      code: 'USERNAME_NOT_FOUND',
      error: 'Username not found.'
    });
  }

  // Account exists. Check Role Mismatch
  if (role) {
    const requestedRole = String(role).toUpperCase();
    if (matchedAdmin && requestedRole === 'TEACHER') {
      recordLoginFailure(rateLimitKey);
      return res.status(403).json({
        success: false,
        code: 'ROLE_MISMATCH',
        error: 'This account belongs to an administrator. Select Administrator Login.'
      });
    }
    if (matchedTeacher && requestedRole === 'ADMIN') {
      recordLoginFailure(rateLimitKey);
      return res.status(403).json({
        success: false,
        code: 'ROLE_MISMATCH',
        error: 'This account belongs to a teacher. Select Teacher Login.'
      });
    }
  }

  // Check Teacher Account Status before credential verification
  if (matchedTeacher) {
    if (matchedTeacher.isDisabled === true || matchedTeacher.status === 'DISABLED') {
      recordLoginFailure(rateLimitKey);
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_DISABLED',
        error: 'This account has been disabled. Contact your administrator.'
      });
    }
    if (matchedTeacher.approvalStatus === 'REJECTED') {
      recordLoginFailure(rateLimitKey);
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_REJECTED',
        error: 'Your teacher registration has been rejected. Contact your administrator.'
      });
    }
  }

  // Resolve stored credential from entity or server vault
  let targetAccount = matchedAdmin || matchedTeacher;
  let storedCredential = targetAccount.password || serverVault[targetAccount.id]?.passwordHash;

  if (!storedCredential && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const remoteVaultPayload = await getOtaStoreDocFromFirestore('ota_server_vault_v1');
      if (remoteVaultPayload?.encrypted) {
        const decrypted = decryptVault(remoteVaultPayload);
        if (decrypted && typeof decrypted === 'object') {
          Object.assign(serverVault, decrypted);
        }
      }
      storedCredential = targetAccount.password || serverVault[targetAccount.id]?.passwordHash;
    } catch (vaultErr) {
      console.warn('[Auth Login] Vault fallback read notice:', vaultErr);
    }
  }

  if (!storedCredential) {
    const envDefaultAdminPass = (process.env.DEFAULT_ADMIN_PASSWORD || '').trim();
    if (matchedAdmin && envDefaultAdminPass.length > 0) {
      const candDigest = crypto.createHash('sha256').update(rawPass).digest();
      const envDigest = crypto.createHash('sha256').update(envDefaultAdminPass).digest();
      if (crypto.timingSafeEqual(candDigest, envDigest)) {
        // Persist bcrypt hash on first login using env-configured initial password
        matchedAdmin.password = bcrypt.hashSync(rawPass, 10);
        matchedAdmin.mustChangePassword = true;
        upsertServerVaultEntry(matchedAdmin, 'ADMIN');
        saveStoreToDisk();
        const adminsArr = Array.isArray(store.keys['ota_admins'])
          ? store.keys['ota_admins']
          : Object.values(store.keys['ota_admins'] || {});
        await Promise.all([
          syncOtaStoreDocToFirestore('ota_admins', adminsArr.map(sanitizeAdminRecord)).catch(() => {}),
          syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {}),
        ]);
        storedCredential = matchedAdmin.password;
      } else {
        recordLoginFailure(rateLimitKey);
        return res.status(401).json({
          success: false,
          code: 'INVALID_PASSWORD',
          error: 'Incorrect password.'
        });
      }
    } else {
      const canClaimPassword = Boolean(
        matchedAdmin &&
        storeHydrationState === 'hydrated' &&
        !getFirestoreHealthState().quotaExceeded
      );
      recordLoginFailure(rateLimitKey);
      return res.status(400).json({
        success: false,
        code: 'CREDENTIAL_MISSING',
        canClaimPassword,
        username: matchedAdmin?.username || cleanUser,
        error: canClaimPassword
          ? 'No password is set for this admin account yet. Set a password below to finish securing it.'
          : 'No password is set for this account yet. Use Forgot Password to set a new password.'
      });
    }
  }

  let isPasswordCorrect = checkPasswordMatch(rawPass, storedCredential);
  if (!isPasswordCorrect) {
    // Self-healing: disk or other cluster node may have updated credentials
    if (checkAndSyncFromDisk()) {
      const refreshedTeachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
      const refreshedAdmins = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'] || {});
      const isTeacherAccount = !!matchedTeacher;
      const refreshed = isTeacherAccount
        ? refreshedTeachers.find((t: any) => t && t.id === targetAccount.id)
        : refreshedAdmins.find((a: any) => a && a.id === targetAccount.id);
      const refreshedCred = refreshed?.password || serverVault[targetAccount.id]?.passwordHash;
      if (refreshedCred) {
        storedCredential = refreshedCred;
        isPasswordCorrect = checkPasswordMatch(rawPass, refreshedCred);
      }
    }
  }

  if (!isPasswordCorrect) {
    recordLoginFailure(rateLimitKey);
    return res.status(401).json({
      success: false,
      code: 'INVALID_PASSWORD',
      error: 'Incorrect password.'
    });
  }

  // Password is correct! Check pending approval for teachers
  if (matchedTeacher) {
    if (matchedTeacher.isApproved === false || matchedTeacher.approvalStatus === 'PENDING') {
      return res.status(403).json({
        success: false,
        code: 'ACCOUNT_PENDING_APPROVAL',
        isPendingApproval: true,
        error: 'Your account is awaiting administrator approval.',
        teacher: { id: matchedTeacher.id, name: matchedTeacher.name, username: matchedTeacher.username, schoolId: matchedTeacher.schoolId }
      });
    }
  }

  // Login successful: reset rate limit tracking
  recordLoginSuccess(rateLimitKey);

  // Upgrade unhashed passwords
  if (typeof targetAccount.password !== 'string' || !/^\$2[aby]\$/.test(targetAccount.password)) {
    targetAccount.password = bcrypt.hashSync(rawPass, 10);
    upsertServerVaultEntry(targetAccount, matchedAdmin ? 'ADMIN' : 'TEACHER');
    saveStoreToDisk();
  }

  if (matchedAdmin) {
    const NOW = Date.now();
    const sessionToken = crypto.randomUUID();
    activeAdminSession = {
      adminId: matchedAdmin.id,
      username: matchedAdmin.username || matchedAdmin.name,
      sessionToken,
      lastActive: NOW
    };

    const mustChange = matchedAdmin.mustChangePassword === true;
    const { password: _p, ...safeAdmin } = matchedAdmin;
    const userPayload = { ...safeAdmin, role: 'ADMIN', mustChangePassword: mustChange };
    const token = jwt.sign({ id: matchedAdmin.id, username: matchedAdmin.username || matchedAdmin.name, role: 'ADMIN', sessionToken }, JWT_SECRET, { expiresIn: '7d' });
    const customToken = await getCustomFirebaseToken(matchedAdmin.id, 'ADMIN', matchedAdmin.username || matchedAdmin.name);

    return res.json({
      success: true,
      token,
      customToken,
      customTokenError: customTokenErrorMsg,
      role: 'ADMIN',
      user: userPayload,
      mustChangePassword: mustChange
    });
  }

  if (matchedTeacher) {
    let autoBoundCount = 0;
    try {
      const bindRes = await autoBindTeacherToActiveTimetables(matchedTeacher);
      if (bindRes.totalBoundCount > 0) {
        autoBoundCount = bindRes.publishedBoundCount;
        store.version = Date.now();
        broadcastToClients('update', {
          version: store.version,
          changedKeys: bindRes.changedKeys
        });
      }
    } catch {}

    const mustChange = !!matchedTeacher.mustChangePassword;
    const userPayload = sanitizeTeacherRecord(matchedTeacher, false);
    const token = jwt.sign({ id: matchedTeacher.id, username: matchedTeacher.username || matchedTeacher.name, role: 'TEACHER' }, JWT_SECRET, { expiresIn: '7d' });
    const customToken = await getCustomFirebaseToken(matchedTeacher.id, 'TEACHER', matchedTeacher.username || matchedTeacher.name);

    return res.json({
      success: true,
      token,
      customToken,
      customTokenError: customTokenErrorMsg,
      role: 'TEACHER',
      user: userPayload,
      mustChangePassword: mustChange,
      autoBoundCount
    });
  }
});

// --- ANTI-BOT EMAIL VERIFICATION & PASSWORD RESET INFRASTRUCTURE (FIRESTORE-BACKED) ---
interface PendingEmailVerification {
  code?: string; // Legacy in-flight plaintext support only; newly created records store codeHash + codeEncrypted
  codeHash?: string;
  codeEncrypted?: { iv: string; tag: string; encrypted: string };
  email: string;
  name?: string;
  username?: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

interface PendingPasswordReset {
  accountKey: string; // `${role}:${targetId}`
  targetId: string;
  role: 'TEACHER' | 'ADMIN';
  username: string;
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const pendingEmailVerifications = new Map<string, PendingEmailVerification>();
const emailSendingLocks = new Set<string>();

const pendingPasswordResets = new Map<string, PendingPasswordReset>();
const passwordResetLocks = new Set<string>();

function matchesPendingVerificationCode(record: PendingEmailVerification, cleanEmail: string, candidateCode: string): boolean {
  if (record.codeHash) {
    return verifyHashedOtpCode(CREDENTIAL_VAULT_KEY, 'SIGNUP_VERIFY', cleanEmail, candidateCode, record.codeHash);
  }
  return Boolean(record.code && record.code === candidateCode);
}

function pruneExpiredOtpMaps(now = Date.now()) {
  for (const [k, v] of pendingEmailVerifications.entries()) {
    if (!v || v.expiresAt <= now) pendingEmailVerifications.delete(k);
  }
  for (const [k, v] of pendingPasswordResets.entries()) {
    if (!v || v.expiresAt <= now) pendingPasswordResets.delete(k);
  }
}

function savePendingVerifications(map: Map<string, PendingEmailVerification>) {
  const now = Date.now();
  pruneExpiredOtpMaps(now);
  const list = Array.from(map.values()).filter(i => i.expiresAt > now);
  syncOtaStoreDocToFirestore('ota_pending_verifications_v1', list).catch(() => {});
}

function savePendingPasswordResets(map: Map<string, PendingPasswordReset>) {
  const now = Date.now();
  pruneExpiredOtpMaps(now);
  const list = Array.from(map.values()).filter(i => i.expiresAt > now);
  syncOtaStoreDocToFirestore('ota_pending_password_resets_v1', list).catch(() => {});
}

function clearLoginRateLimitsForIdentifiers(identifiers: Array<string | undefined>) {
  const needles = identifiers
    .map(v => (typeof v === 'string' ? v.trim().toLowerCase() : ''))
    .filter(Boolean);
  if (needles.length === 0) return;
  for (const key of Array.from(loginRateLimits.keys())) {
    if (needles.some(n => key.endsWith(`_${n}`))) {
      loginRateLimits.delete(key);
    }
  }
}

// Real-Time Multi-Container Firestore Subscription with Auto-Reconnect
let unsubscribeStoreListener: (() => void) | null = null;
let unsubscribeSchoolsListener: (() => void) | null = null;
let firestoreReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let firestoreReconnectAttempt = 0;

function stopServerFirestoreListeners() {
  if (firestoreReconnectTimer) {
    clearTimeout(firestoreReconnectTimer);
    firestoreReconnectTimer = null;
  }
  if (unsubscribeStoreListener) {
    try { unsubscribeStoreListener(); } catch {}
    unsubscribeStoreListener = null;
  }
  if (unsubscribeSchoolsListener) {
    try { unsubscribeSchoolsListener(); } catch {}
    unsubscribeSchoolsListener = null;
  }
}

function scheduleFirestoreListenerReconnect(err?: any) {
  if (firestoreReconnectTimer) return;
  const isQuota = isFirestoreQuotaError(err) || getFirestoreHealthState().quotaExceeded;
  if (isQuota) {
    if (err) markFirestoreError(err);
    const until = getFirestoreHealthState().quotaExceededUntil;
    const waitMs = Math.max(15 * 60 * 1000, until > Date.now() ? until - Date.now() : 0);
    firestoreReconnectAttempt = 0;
    console.warn(`[Server Firestore Listener] Read quota reached; pausing listener reconnect for ${Math.round(waitMs / 60000)} minute(s) to protect database quota.`);
    firestoreReconnectTimer = setTimeout(() => {
      firestoreReconnectTimer = null;
      setupServerFirestoreListeners();
    }, waitMs);
    if (typeof firestoreReconnectTimer.unref === 'function') {
      firestoreReconnectTimer.unref();
    }
    return;
  }

  // Exponential backoff capped at 15 minutes so errors never trigger read storms
  const delayMs = Math.min(15 * 60 * 1000, 15000 * Math.pow(2, firestoreReconnectAttempt));
  firestoreReconnectAttempt = Math.min(firestoreReconnectAttempt + 1, 6);
  firestoreReconnectTimer = setTimeout(() => {
    firestoreReconnectTimer = null;
    setupServerFirestoreListeners();
  }, delayMs);
  if (typeof firestoreReconnectTimer.unref === 'function') {
    firestoreReconnectTimer.unref();
  }
}

function setupServerFirestoreListeners(initialHooks?: {
  onStoreFirstSnapshot?: (docs: any[]) => void;
  onSchoolsFirstSnapshot?: (docs: any[]) => void;
  onError?: (err: any) => void;
}) {
  stopServerFirestoreListeners();
  if (getFirestoreHealthState().quotaExceeded) {
    scheduleFirestoreListenerReconnect();
    if (initialHooks?.onError) {
      initialHooks.onError(new Error('Database read limit reached for today.'));
    }
    return;
  }

  let handledInitialStore = false;
  let handledInitialSchools = false;

  const handleStoreSnapshot = (snapshot: any) => {
    firestoreReconnectAttempt = 0;
    clearFirestoreQuotaState();
    if (!handledInitialStore) {
      handledInitialStore = true;
      if (initialHooks?.onStoreFirstSnapshot) {
        initialHooks.onStoreFirstSnapshot(snapshot.docs || []);
        return;
      }
      if (storeHydrationState !== 'hydrated') {
        const applied = applyFullFirestoreDocsToStore(snapshot.docs || []);
        storeHydrationState = 'hydrated';
        lastHydrationError = '';
        if (applied.modified) {
          console.log('[Server Firestore Listener] Re-hydrated authoritative store after recovery.');
          broadcastToClients('init', { version: store.version, keys: getSanitizedKeys('ADMIN') });
        }
        return;
      }
    }
    let storeModified = false;
    const changedBatch: Record<string, any> = {};

    snapshot.docChanges().forEach((change: any) => {
      const key = change.doc.id;
      if (key === 'app_state' || key.startsWith('ota_backup_chunk_')) return;
      if (isFirestoreKeyWriteActive(key)) return;

      if (change.type === 'removed') {
        if (key === 'ota_pending_verifications_v1') {
          pendingEmailVerifications.clear();
          return;
        }
        if (key === 'ota_pending_password_resets_v1') {
          pendingPasswordResets.clear();
          return;
        }
        // Only transient drafts may be deleted remotely via snapshot; never wipe authoritative collections transiently
        if (key === 'ota_timetable_draft_v1' && store.keys[key] !== undefined) {
          delete store.keys[key];
          storeModified = true;
          changedBatch[key] = null;
        }
        return;
      }

      const data = change.doc.data();
      if (!data || data.payload === undefined) return;
      const remoteUpdatedAt = Number(data.updatedAt || 0);
      if (remoteUpdatedAt > 0 && remoteUpdatedAt < getLastFirestoreWriteAt(key)) {
        return;
      }

      if (key === 'ota_server_vault_v1') {
        if (data.payload && data.payload.encrypted) {
          const decrypted = decryptVault(data.payload);
          if (decrypted && typeof decrypted === 'object') {
            Object.assign(serverVault, decrypted);
          }
        }
        return;
      }

      if (key === 'ota_pending_verifications_v1') {
        if (Array.isArray(data.payload)) {
          const now = Date.now();
          pendingEmailVerifications.clear();
          data.payload.forEach((item: any) => {
            if (item && item.email && item.expiresAt > now) {
              pendingEmailVerifications.set(item.email, item);
            }
          });
        }
        return;
      }

      if (key === 'ota_pending_password_resets_v1') {
        if (Array.isArray(data.payload)) {
          const now = Date.now();
          const prevMap = new Map(pendingPasswordResets);
          pendingPasswordResets.clear();
          data.payload.forEach((item: any) => {
            if (item && item.accountKey && item.codeHash && item.expiresAt > now) {
              const localRec = prevMap.get(item.accountKey);
              if (localRec && localRec.codeHash === item.codeHash && localRec.attempts > (item.attempts || 0)) {
                item.attempts = localRec.attempts;
              }
              pendingPasswordResets.set(item.accountKey, item);
            }
          });
        }
        return;
      }

      if (key === 'ota_teachers_v3') {
        const remoteList = Array.isArray(data.payload) ? data.payload : Object.values(data.payload || {});
        const localList = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});

        const reconciled: any[] = [];
        remoteList.forEach((rt: any) => {
          if (!rt || !rt.id || isSyntheticTestTeacher(rt)) return;
          reconciled.push(rehydrateTeacherRecord(rt, localList));
        });

        if (JSON.stringify(localList) !== JSON.stringify(reconciled)) {
          store.keys['ota_teachers_v3'] = reconciled;
          storeModified = true;
          changedBatch['ota_teachers_v3'] = reconciled.map((t: any) => sanitizeTeacherRecord(t, false));
        }
        return;
      }

      if (key === 'ota_admins') {
        const remoteList = Array.isArray(data.payload) ? data.payload : Object.values(data.payload || {});
        const localList = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'] || {});
        const reconciled: any[] = [];
        remoteList.forEach((ra: any) => {
          if (!ra || !ra.id) return;
          const rec = rehydrateAdminRecord(ra, localList);
          if (DEVELOPER_EMAIL && (rec.username === 'admin' || rec.id === 'admin1') && typeof rec.adminEmail === 'string' && rec.adminEmail.trim().toLowerCase() === DEVELOPER_EMAIL) {
            rec.adminEmail = '';
          }
          reconciled.push(rec);
        });
        if (JSON.stringify(localList) !== JSON.stringify(reconciled)) {
          store.keys['ota_admins'] = reconciled;
          storeModified = true;
          changedBatch['ota_admins'] = reconciled.map(sanitizeAdminRecord);
        }
        return;
      }

      const normalizedIncoming = Array.isArray(data.payload)
        ? enforceListRetentionAndBudget(key, data.payload)
        : data.payload;
      // Guard baseline catalog collections from being wiped by a spurious empty array snapshot
      const BASELINE_PROTECTED_KEYS = new Set([
        'ota_subjects_v2',
        'ota_classes',
        'ota_rooms',
        'ota_schools_v1',
        'ota_admins'
      ]);
      if (
        BASELINE_PROTECTED_KEYS.has(key) &&
        Array.isArray(normalizedIncoming) &&
        normalizedIncoming.length === 0 &&
        Array.isArray(store.keys[key]) &&
        store.keys[key].length > 0
      ) {
        return;
      }
      if (JSON.stringify(store.keys[key]) !== JSON.stringify(normalizedIncoming)) {
        store.keys[key] = normalizedIncoming;
        storeModified = true;
        changedBatch[key] = normalizedIncoming;
      }
    });

    if (storeModified) {
      store.version = Date.now();
      broadcastToClients('update', {
        version: store.version,
        changedKeys: changedBatch
      });
    }
  };

  const handleSchoolsSnapshot = (snapshot: any) => {
    firestoreReconnectAttempt = 0;
    clearFirestoreQuotaState();
    if (!handledInitialSchools) {
      handledInitialSchools = true;
      if (initialHooks?.onSchoolsFirstSnapshot) {
        initialHooks.onSchoolsFirstSnapshot(snapshot.docs || []);
        return;
      }
    }
    const existingRaw = Array.isArray(store.keys['ota_schools_v1'])
      ? [...store.keys['ota_schools_v1']]
      : Object.values(store.keys['ota_schools_v1'] || {});
    let changed = false;

    snapshot.docChanges().forEach((change: any) => {
      const sData = change.doc.data();
      const sId = sData?.id || change.doc.id;
      if (!sId || sId === 'ota_total_academy') return;
      if (change.type === 'removed') {
        const next = existingRaw.filter((s: any) => s && s.id !== sId);
        if (next.length !== existingRaw.length) {
          existingRaw.splice(0, existingRaw.length, ...next);
          changed = true;
        }
      } else if (sData && sData.name) {
        const idx = existingRaw.findIndex((s: any) => s && s.id === sId);
        if (idx >= 0) {
          if (JSON.stringify(existingRaw[idx]) !== JSON.stringify(sData)) {
            existingRaw[idx] = sData;
            changed = true;
          }
        } else {
          existingRaw.push(sData);
          changed = true;
        }
      }
    });

    if (changed) {
      store.keys['ota_schools_v1'] = existingRaw;
      store.version = Date.now();
      broadcastToClients('update', {
        version: store.version,
        changedKeys: { ota_schools_v1: existingRaw }
      });
    }
  };

  const handleListenerFailure = (label: string, err: any) => {
    const isQuota = markFirestoreError(err);
    console.warn(`[Server Firestore ${label} Listener Notice]`, err?.message || err);
    if (storeHydrationState !== 'hydrated' || isQuota) {
      storeHydrationState = isQuota ? 'failed_quota' : 'failed_error';
      lastHydrationError = err?.message || String(err);
    }
    stopServerFirestoreListeners();
    scheduleFirestoreListenerReconnect(err);
    if (initialHooks?.onError) {
      initialHooks.onError(err);
    }
  };

  try {
    if (hasAdminCredentials && adminDb) {
      unsubscribeStoreListener = adminDb.collection('ota_app_store').onSnapshot(
        handleStoreSnapshot,
        (err) => handleListenerFailure('Real-time', err)
      );
      unsubscribeSchoolsListener = adminDb.collection('schools').onSnapshot(
        handleSchoolsSnapshot,
        (err) => handleListenerFailure('Schools', err)
      );
      return;
    }
    console.warn('[Server Firestore Listener] Admin SDK credentials unavailable; skipping direct Firestore listeners.');
    if (initialHooks?.onError) {
      initialHooks.onError(new Error('Firebase Admin SDK credentials unavailable'));
    }
  } catch (err) {
    handleListenerFailure('Setup', err);
  }
}

function hydrateAndListenOnce(timeoutMs: number = 12000): Promise<HydrationResult> {
  return new Promise<HydrationResult>((resolve) => {
    let settled = false;
    let storeDocs: any[] | null = null;
    let schoolDocs: any[] | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: HydrationResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    const tryComplete = () => {
      if (storeDocs !== null && schoolDocs !== null) {
        const applied = applyFullFirestoreDocsToStore(storeDocs, schoolDocs);
        storeHydrationState = 'hydrated';
        lastHydrationError = '';
        if (applied.modified) {
          console.log('[Server Startup] Hydrated store via single-pass Firestore listener (no duplicate reads).');
        }
        finish({ success: true, hydratedDocIds: applied.hydratedDocIds, modified: applied.modified });
      }
    };

    timer = setTimeout(() => {
      if (storeDocs !== null) {
        const applied = applyFullFirestoreDocsToStore(storeDocs, schoolDocs || []);
        storeHydrationState = 'hydrated';
        lastHydrationError = '';
        finish({ success: true, hydratedDocIds: applied.hydratedDocIds, modified: applied.modified });
        return;
      }
      storeHydrationState = getFirestoreHealthState().quotaExceeded ? 'failed_quota' : 'failed_error';
      lastHydrationError = `Firestore initial snapshot timed out after ${timeoutMs}ms`;
      console.warn(`[Server Startup] ${lastHydrationError}`);
      finish({
        success: false,
        hydratedDocIds: new Set<string>(),
        modified: false,
        quotaExceeded: getFirestoreHealthState().quotaExceeded,
        error: lastHydrationError,
      });
    }, timeoutMs);

    setupServerFirestoreListeners({
      onStoreFirstSnapshot: (docs) => {
        storeDocs = docs;
        tryComplete();
      },
      onSchoolsFirstSnapshot: (docs) => {
        schoolDocs = docs;
        tryComplete();
      },
      onError: (err) => {
        const quotaExceeded = isFirestoreQuotaError(err) || getFirestoreHealthState().quotaExceeded;
        finish({
          success: false,
          hydratedDocIds: new Set<string>(),
          modified: false,
          quotaExceeded,
          error: err?.message || String(err),
        });
      },
    });
  });
}

// Lightweight Render / Load Balancer Health Check Endpoint
app.get('/api/health', (_req, res) => {
  return res.status(200).json({
    status: 'ok',
    timestamp: Date.now(),
    uptime: process.uptime()
  });
});

// System Readiness & Health Check Endpoint
app.get('/api/ready', (req, res) => {
  const adminsObj = store.keys['ota_admins'] || [];
  const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const schoolsObj = store.keys['ota_schools_v1'] || [];
  const schoolList = Array.isArray(schoolsObj) ? schoolsObj : Object.values(schoolsObj);

  return res.json({
    status: 'ready',
    timestamp: Date.now(),
    uptime: process.uptime(),
    auth: {
      adminAuthReady: !!adminAuth,
      adminDbReady: !!adminDb,
      hasServiceAccount: hasAdminCredentials
    },
    vault: {
      vaultReady: true,
      entriesCount: Object.keys(serverVault).length
    },
    records: {
      adminsCount: adminList.length,
      teachersCount: teacherList.length,
      schoolsCount: schoolList.length
    }
  });
});

// Endpoint to send institutional notifications via email (Authenticated staff/admin only)
app.post('/api/notifications/send-email', requireAuth, async (req, res) => {
  const { recipientEmail, title, message, details, category, recipientName } = req.body;
  if (!recipientEmail || typeof recipientEmail !== 'string' || !isValidEmailAddress(recipientEmail)) {
    return res.status(400).json({ success: false, error: 'A valid recipient email is required.' });
  }

  const cleanEmail = recipientEmail.trim().toLowerCase();
  const caller = (req as any).user;
  const callerRole = String(caller?.role || '').toUpperCase();
  const isPrivilegedCaller = callerRole === 'ADMIN' || callerRole === 'SUPER_ADMIN' || callerRole === 'DEVELOPER';
  if (!isPrivilegedCaller) {
    const knownEmails = new Set<string>();
    const rawTeachers = Array.isArray(store.keys['ota_teachers_v3'])
      ? store.keys['ota_teachers_v3']
      : Object.values(store.keys['ota_teachers_v3'] || {});
    for (const t of rawTeachers as any[]) {
      if (typeof t?.contactEmail === 'string' && t.contactEmail.trim()) {
        knownEmails.add(t.contactEmail.trim().toLowerCase());
      }
    }
    const rawAdmins = Array.isArray(store.keys['ota_admins'])
      ? store.keys['ota_admins']
      : Object.values(store.keys['ota_admins'] || {});
    for (const a of rawAdmins as any[]) {
      if (typeof a?.email === 'string' && a.email.trim()) {
        knownEmails.add(a.email.trim().toLowerCase());
      }
    }
    if (!knownEmails.has(cleanEmail)) {
      return res.status(403).json({ success: false, error: 'You can only send notifications to registered staff email addresses.' });
    }
  }
  const rawTitle = typeof title === 'string' && title.trim() ? title.trim() : 'Important Notice';
  const rawMessage = typeof message === 'string' ? message : '';
  const rawDetails = typeof details === 'string' ? details : '';
  const rawCategory = typeof category === 'string' && category.trim() ? category.trim() : 'ACADEMIC NOTICE';

  const isAlert = rawCategory === 'ALERT' || rawTitle.toUpperCase().includes('ALERT');
  const accentColor = isAlert ? '#dc2626' : rawCategory === 'REQUEST' ? '#7c3aed' : '#2563eb';

  let safePortalHref = 'https://pentric.app';
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (/^https?:\/\/[a-zA-Z0-9.-]+(:\d+)?$/i.test(rawOrigin)) {
    safePortalHref = rawOrigin;
  }

  const mainContentHtml = `
    <div style="text-align: left;">
      <p style="font-size: 15px; color: #1e293b; margin: 0 0 16px 0;">
        Hello <strong>${escapeEmailHtml(recipientName || 'Faculty Member')}</strong>,
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 16px; padding: 22px; margin: 20px 0; text-align: left;">
        <h3 style="margin: 0 0 10px 0; color: #0f172a; font-size: 17px; font-weight: 800;">
          ${escapeEmailHtml(rawTitle)}
        </h3>
        <div style="margin: 0; color: #475569; font-size: 14px; line-height: 1.65;">
          ${escapeEmailHtml(rawMessage).replace(/\r?\n/g, '<br/>')}
        </div>
        ${rawDetails ? `
          <div style="margin-top: 14px; padding-top: 14px; border-top: 1px dashed #cbd5e1; font-size: 13px; color: #64748b; font-family: monospace; word-break: break-word;">
            ${escapeEmailHtml(rawDetails).replace(/\r?\n/g, '<br/>')}
          </div>
        ` : ''}
      </div>
      <div style="text-align: center; margin-top: 26px;">
        <a href="${escapeEmailHtml(safePortalHref)}" style="display: inline-block; background: ${accentColor}; color: #ffffff; text-decoration: none; padding: 12px 28px; border-radius: 12px; font-weight: 700; font-size: 14px; box-shadow: 0 4px 12px rgba(37,99,235,0.25);">
          Open Portal & View Schedule →
        </a>
      </div>
    </div>
  `;

  const htmlContent = buildEmailTemplate({
    title: rawTitle,
    preheader: rawMessage ? rawMessage.substring(0, 100) : 'New notification from Pentric Timetable',
    accentColor,
    badgeText: rawCategory,
    heroTitle: rawTitle,
    mainContentHtml,
    footerNote: 'You received this notification because your email is registered as an official faculty member.'
  });

  const mailResult = await sendEmailMessage({
    to: cleanEmail,
    subject: `📢 ${rawTitle.replace(/[\r\n\0]+/g, ' ')}`,
    text: `${rawTitle}\n\n${rawMessage}\n\n${rawDetails}`,
    html: htmlContent,
    fromName: 'Pentric Notification'
  });

  if (mailResult.success) {
    return res.json({ success: true, transport: mailResult.transport, message: `Notification email dispatched to ${cleanEmail}.` });
  } else {
    return res.status(502).json({ success: false, error: mailResult.error || 'Failed to deliver notification email.' });
  }
});

// Mandatory Admin Password Change Endpoint (Hardened Security)
app.post('/api/auth/change-admin-password', requireAdmin, async (req, res) => {
  const caller = (req as any).user;
  const { adminId, newPassword } = req.body;
  if (!adminId || typeof newPassword === 'undefined') {
    return res.status(400).json({ success: false, error: 'Administrator ID and new password are required.' });
  }

  const rawPass = typeof newPassword === 'string' ? newPassword : String(newPassword);
  if (rawPass.length < 8) {
    return res.status(400).json({ success: false, error: 'Password must be at least 8 characters long.' });
  }

  if (rawPass === 'admin123' || rawPass === 'admin' || rawPass.toLowerCase() === 'password') {
    return res.status(400).json({ success: false, error: 'Security Violation: You cannot reuse the default insecure password.' });
  }

  const adminsObj = store.keys['ota_admins'] || [];
  let adminList: any[] = Array.isArray(adminsObj) ? [...adminsObj] : Object.values(adminsObj);
  const idx = adminList.findIndex((a: any) => a && (a.id === adminId || a.username === adminId));

  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'Administrator account not found.' });
  }

  if (caller.id !== adminList[idx].id && caller.tier !== 'SUPER_ADMIN') {
    return res.status(403).json({ success: false, error: 'Forbidden: Insufficient privileges to change another administrator password.' });
  }

  const hashedPassword = bcrypt.hashSync(rawPass, 10);
  adminList[idx].password = hashedPassword;
  adminList[idx].mustChangePassword = false;
  adminList[idx].updatedAt = Date.now();

  upsertServerVaultEntry(adminList[idx], 'ADMIN');

  store.keys['ota_admins'] = adminList;
  store.version = Date.now();
  saveStoreToDisk();

  try {
    await syncOtaStoreDocToFirestore('ota_admins', adminList.map(sanitizeAdminRecord));
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
  } catch {}

  // Add audit log entry
  const auditLog = {
    id: 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    actorName: adminList[idx].name || 'Administrator',
    actorRole: 'ADMIN',
    action: 'ADMIN_PASSWORD_HARDENED',
    details: 'Administrator default password replaced with cryptographically secure credentials. Access hardened.',
    timestamp: Date.now()
  };

  let auditList: any[] = [];
  if (Array.isArray(store.keys['ota_audit_logs_v1'])) {
    auditList = [...store.keys['ota_audit_logs_v1']];
  } else if (store.keys['ota_audit_logs_v1']) {
    auditList = Object.values(store.keys['ota_audit_logs_v1']);
  }
  const boundedAuditList = enforceListRetentionAndBudget('ota_audit_logs_v1', [auditLog, ...auditList]);
  store.keys['ota_audit_logs_v1'] = boundedAuditList;
  syncOtaStoreDocToFirestore('ota_audit_logs_v1', boundedAuditList).catch(() => {});
  saveStoreToDisk();

  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_admins: adminList.map(sanitizeAdminRecord),
      ota_audit_logs_v1: boundedAuditList
    }
  });

  return res.json({
    success: true,
    message: 'Administrator password successfully updated. Default access credentials hardened.'
  });
});

// Send 6-Digit Email Verification Code Route
app.post('/api/auth/send-verification-code', async (req, res) => {
  const { email, username, name } = req.body;
  if (!email || typeof email !== 'string') {
    return res.status(400).json({ success: false, error: 'Email address is required.' });
  }

  const cleanEmail = email.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ success: false, error: 'Please enter a valid email address (e.g. yourname@gmail.com).' });
  }

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  const currentTeacherList: any[] = Array.isArray(teachersObj) ? [...teachersObj] : Object.values(teachersObj);

  if (username) {
    const cleanUser = String(username).trim().toLowerCase();
    const existingUser = currentTeacherList.find((t: any) => t && (t.username || '').trim().toLowerCase() === cleanUser);
    if (existingUser) {
      return res.status(400).json({ success: false, error: 'Username is already taken. Please choose another username.' });
    }
  }

  // Check if email already registered (either approved or pending)
  const existingEmail = currentTeacherList.find((t: any) => t && (t.contactEmail || t.email || '').trim().toLowerCase() === cleanEmail);
  if (existingEmail) {
    return res.status(400).json({ success: false, error: 'An account with this email address already exists. Please log in instead.' });
  }

  if (emailSendingLocks.has(cleanEmail)) {
    return res.status(429).json({ success: false, error: 'A verification request is already in progress for this email address. Please wait.' });
  }

  // Rate limit: 30 seconds cooldown between successfully sent codes for same email
  const existingRecord = pendingEmailVerifications.get(cleanEmail);
  const now = Date.now();
  if (existingRecord && (now - existingRecord.lastSentAt) < 30000) {
    const secondsLeft = Math.ceil((30000 - (now - existingRecord.lastSentAt)) / 1000);
    return res.status(429).json({ 
      success: false, 
      error: `Please wait ${secondsLeft}s before requesting a new code.`
    });
  }

  emailSendingLocks.add(cleanEmail);
  try {
    // Generate cryptographically unique 6-digit numeric verification code
    const code = crypto.randomInt(100000, 1000000).toString();

    const mailResult = await sendVerificationEmail(cleanEmail, code, name);
    if (!mailResult.success) {
      // Clear pending verification state so no cooldown or valid code is left behind on delivery failure
      pendingEmailVerifications.delete(cleanEmail);
      await updateOtaStoreListInFirestore('ota_pending_verifications_v1', (list: any[]) =>
        list.filter((i: any) => i && i.email !== cleanEmail && i.expiresAt > now)
      );
      return res.status(502).json({
        success: false,
        error: mailResult.error || 'Failed to deliver verification email. Please check your email address or try again.'
      });
    }

    const record: PendingEmailVerification = {
      codeHash: hashOtpCode(CREDENTIAL_VAULT_KEY, 'SIGNUP_VERIFY', cleanEmail, code),
      codeEncrypted: encryptVault({ code }),
      email: cleanEmail,
      name: name ? String(name).trim() : undefined,
      username: username ? String(username).trim().toLowerCase() : undefined,
      expiresAt: now + 15 * 60 * 1000, // 15 mins expiry
      attempts: 0,
      lastSentAt: now
    };
    pendingEmailVerifications.set(cleanEmail, record);

    await updateOtaStoreListInFirestore('ota_pending_verifications_v1', (list: any[]) => {
      const filtered = list.filter((i: any) => i && i.email !== cleanEmail && i.expiresAt > now);
      filtered.push(record);
      return filtered;
    });

    // NEVER return verification code or devCode in HTTP response
    return res.json({
      success: true,
      transport: mailResult.transport,
      sender: mailResult.sender,
      message: `A 6-digit verification code has been dispatched to ${cleanEmail}${mailResult.sender ? ` from ${mailResult.sender}` : ''}. Check your inbox, Updates, or Spam folder.`
    });
  } finally {
    emailSendingLocks.delete(cleanEmail);
  }
});

// Verify 6-digit Code Route
app.post('/api/auth/verify-code', async (req, res) => {
  const { email, code } = req.body;
  if (!email || !code) {
    return res.status(400).json({ success: false, error: 'Email and verification code are required.' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanCode = String(code).trim();

  let record = pendingEmailVerifications.get(cleanEmail);
  if (!record && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const payload = await getOtaStoreDocFromFirestore('ota_pending_verifications_v1');
      if (Array.isArray(payload)) {
        const found = payload.find((item: any) => item && item.email === cleanEmail && item.expiresAt > Date.now());
        if (found) {
          pendingEmailVerifications.set(cleanEmail, found);
          record = found;
        }
      }
    } catch {}
  }
  if (!record) {
    return res.status(400).json({ success: false, error: 'No verification code found. Please request a new code.' });
  }

  if (Date.now() > record.expiresAt) {
    pendingEmailVerifications.delete(cleanEmail);
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ success: false, error: 'Verification code has expired. Please request a new one.' });
  }

  if (record.attempts >= 5) {
    pendingEmailVerifications.delete(cleanEmail);
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ success: false, error: 'Too many failed attempts. Please request a new code.' });
  }

  if (!matchesPendingVerificationCode(record, cleanEmail, cleanCode)) {
    record.attempts++;
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ 
      success: false, 
      error: `Invalid code. ${Math.max(0, 5 - record.attempts)} attempt(s) remaining.` 
    });
  }

  return res.json({ success: true, message: 'Code verified successfully.' });
});

// Public Approval Status Poll Route (Used by pending teacher waiting room on Device B)
app.get('/api/auth/approval-status', async (req, res) => {
  const teacherId = typeof req.query.teacherId === 'string' ? req.query.teacherId.trim() : '';
  const username = typeof req.query.username === 'string' ? req.query.username.trim().toLowerCase() : '';
  if (!teacherId && !username) {
    return res.status(400).json({ success: false, error: 'teacherId or username required' });
  }

  let teachersObj = store.keys['ota_teachers_v3'] || [];
  let list: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  let match = list.find((t: any) => t && ((teacherId && t.id === teacherId) || (username && (t.username || '').toLowerCase() === username)));

  if (!match && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const remote = await getOtaStoreDocFromFirestore('ota_teachers_v3');
      if (Array.isArray(remote)) {
        match = remote.find((t: any) => t && ((teacherId && t.id === teacherId) || (username && (t.username || '').toLowerCase() === username)));
      }
    } catch {}
  }

  if (!match) {
    return res.json({ success: true, status: 'NOT_FOUND' });
  }

  const status = match.isApproved && match.approvalStatus === 'APPROVED'
    ? 'APPROVED'
    : (match.approvalStatus === 'REJECTED' ? 'REJECTED' : 'PENDING');

  return res.json({
    success: true,
    status,
    rejectionReason: match.rejectionReason
  });
});

// Signup Route with Anti-Bot 6-Digit Email Verification
app.post('/api/auth/signup', async (req, res) => {
  const { name, username, password, email, verificationCode } = req.body;
  if (!name || !username || !password) {
    return res.status(400).json({ success: false, error: 'Name, username, and password are required.' });
  }

  if (!email) {
    return res.status(400).json({ success: false, error: 'Email address is required for anti-bot verification.' });
  }

  if (!verificationCode) {
    return res.status(400).json({ success: false, error: 'Please enter the 6-digit verification code sent to your email.' });
  }

  const cleanUser = String(username).trim().toLowerCase();
  const cleanName = String(name).trim();
  const rawPass = typeof password === 'string' ? password : String(password);
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanCode = String(verificationCode).trim();

  if (rawPass.length < 4) {
    return res.status(400).json({ success: false, error: 'Password must be at least 4 characters long.' });
  }

  // Verify the 6-digit code against pending verifications (Firestore-backed for multi-container support)
  let record = pendingEmailVerifications.get(cleanEmail);
  if (!record && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const payload = await getOtaStoreDocFromFirestore('ota_pending_verifications_v1');
      if (Array.isArray(payload)) {
        const found = payload.find((item: any) => item && item.email === cleanEmail && item.expiresAt > Date.now());
        if (found) {
          pendingEmailVerifications.set(cleanEmail, found);
          record = found;
        }
      }
    } catch {}
  }
  if (!record) {
    return res.status(400).json({ success: false, error: 'No active verification code found for this email. Please request a code.' });
  }

  if (Date.now() > record.expiresAt) {
    pendingEmailVerifications.delete(cleanEmail);
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ success: false, error: 'Verification code has expired. Please request a new one.' });
  }

  if (record.attempts >= 5) {
    pendingEmailVerifications.delete(cleanEmail);
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ success: false, error: 'Too many failed verification attempts. Please request a new code.' });
  }

  if (!matchesPendingVerificationCode(record, cleanEmail, cleanCode)) {
    record.attempts++;
    savePendingVerifications(pendingEmailVerifications);
    return res.status(400).json({ success: false, error: `Invalid verification code (${Math.max(0, 5 - record.attempts)} attempts left). Check your email.` });
  }

  // Code verified! Remove from pending in memory and Firestore
  pendingEmailVerifications.delete(cleanEmail);
  await updateOtaStoreListInFirestore('ota_pending_verifications_v1', (list: any[]) =>
    list.filter((i: any) => i && i.email !== cleanEmail && i.expiresAt > Date.now())
  );

  // Pull latest teachers from Firestore only when live listener is not already hydrated in memory
  if (shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const latestRemoteTeachers = await getOtaStoreDocFromFirestore('ota_teachers_v3');
      if (Array.isArray(latestRemoteTeachers)) {
        const currentMem = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : [];
        const merged: any[] = [];
        latestRemoteTeachers.forEach((rt: any) => {
          if (!rt || !rt.id) return;
          merged.push(rehydrateTeacherRecord(rt, currentMem));
        });
        store.keys['ota_teachers_v3'] = merged;
      }
    } catch {}
  }

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  let currentTeacherList: any[] = Array.isArray(teachersObj) ? [...teachersObj] : Object.values(teachersObj);

  const existing = currentTeacherList.find((t: any) => {
    if (!t) return false;
    const uName = (t.username || '').trim().toLowerCase();
    return uName === cleanUser;
  });

  if (existing) {
    return res.status(400).json({ success: false, error: 'Username is already taken.' });
  }

  const existingEmail = currentTeacherList.find((t: any) => {
    if (!t) return false;
    const e = (t.contactEmail || t.email || '').trim().toLowerCase();
    return e === cleanEmail;
  });

  if (existingEmail) {
    return res.status(400).json({ success: false, error: 'An account with this email address already exists. Please log in instead.' });
  }

  const recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  const calendarToken = 'cal_' + crypto.randomBytes(6).toString('hex') + Date.now().toString(36);
  const newTeacherId = 't_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');

  const buildAvailability = () => {
    const grid: Record<number, Record<number, string>> = {};
    for (let day = 0; day < 5; day++) {
      grid[day] = {};
      for (let period = 0; period < 8; period++) {
        grid[day][period] = 'AVAILABLE';
      }
    }
    return grid;
  };

  const schoolId = req.body.schoolId || 'ota_total_academy';
  const passwordHash = bcrypt.hashSync(rawPass, 10);

  const newTeacher = {
    id: newTeacherId,
    name: cleanName,
    username: cleanUser,
    password: passwordHash,
    recoveryCode,
    calendarToken,
    subjectsTaught: [],
    assignedClasses: [],
    availability: buildAvailability(),
    isCompleted: false,
    contactEmail: cleanEmail,
    emailVerified: true,
    mustChangePassword: false,
    role: 'TEACHER',
    schoolId,
    isApproved: false,
    approvalStatus: 'PENDING',
    registeredAt: Date.now()
  };

  upsertServerVaultEntry(newTeacher, 'TEACHER');

  const safeTeacherForFirestore = sanitizeTeacherRecord(newTeacher, false);

  // Transactional Firestore update guarantees concurrent signups never overwrite each other
  const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (remoteList: any[]) => {
    const filtered = remoteList.filter((t: any) => t && t.id !== newTeacherId);
    filtered.push(safeTeacherForFirestore);
    return filtered;
  });

  if (txTeachers) {
    store.keys['ota_teachers_v3'] = txTeachers.map((rt: any) =>
      rt.id === newTeacherId ? newTeacher : rehydrateTeacherRecord(rt, currentTeacherList)
    );
  } else {
    currentTeacherList.push(newTeacher);
    store.keys['ota_teachers_v3'] = currentTeacherList;
  }

  // Anti-Imposter Protection: Send instant notification and alert to Administration
  const adminAlert = {
    id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    recipientId: 'ADMIN',
    title: `⚠️ New Staff Verification Needed: ${cleanName}`,
    message: `${cleanName} (@${cleanUser}, ${cleanEmail}) registered as a teacher. Email verified via 6-digit anti-bot code ✅. Please verify faculty approval.`,
    details: `Teacher ID: ${newTeacherId}. Verified Email: ${cleanEmail}. Registered for school: ${schoolId}. Use Faculty Approvals to approve or reject.`,
    type: 'ALERT',
    category: 'REQUEST',
    isRead: false,
    timestamp: Date.now()
  };

  const txNotifs = await updateOtaStoreListInFirestore('ota_notifications_v2', (remoteNotifs: any[]) => {
    const next = [adminAlert, ...remoteNotifs.filter((n: any) => n && n.id !== adminAlert.id)];
    return next.slice(0, 300);
  });
  if (txNotifs) {
    store.keys['ota_notifications_v2'] = txNotifs;
  } else {
    let notifList: any[] = Array.isArray(store.keys['ota_notifications_v2']) ? [...store.keys['ota_notifications_v2']] : [];
    notifList.unshift(adminAlert);
    store.keys['ota_notifications_v2'] = notifList;
  }

  store.version = Date.now();
  await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));

  const safeTeacher = sanitizeTeacherRecord(newTeacher, false);
  const adminSanitized = getSanitizedKeys('ADMIN');

  // Broadcast the new teacher and notification immediately to admins and active tabs
  broadcastToClients('update', {
    version: store.version,
    key: 'ota_teachers_v3',
    item_id: newTeacherId,
    data: safeTeacher,
    changedKeys: {
      ota_teachers_v3: adminSanitized['ota_teachers_v3'],
      ota_notifications_v2: adminSanitized['ota_notifications_v2']
    }
  });

  const token = jwt.sign({ id: newTeacherId, username: newTeacher.username, role: 'TEACHER' }, JWT_SECRET, { expiresIn: '7d' });
  let customToken;
  try {
    customToken = await adminAuth.createCustomToken(newTeacherId, { role: 'TEACHER', userId: newTeacherId, username: newTeacher.username });
  } catch (e) {
    // Custom token is optional
  }

  return res.json({
    success: true,
    token,
    customToken,
    user: safeTeacher,
    isPendingApproval: true,
    message: 'Faculty account registered. Your school administrator has been notified to verify your staff credentials before granting access.'
  });
});

interface TeacherScrubResult {
  changed: boolean;
  timetableChanged: boolean;
  draftChanged: boolean;
  jambSubjectsChanged: boolean;
  jambAssignmentsChanged: boolean;
  removedFromTimetable: number;
  removedFromDraft: number;
  removedFromJambSubjects: number;
  removedFromJambAssignments: number;
  removedTeacherIds: string[];
  changedKeys: string[];
}

function scrubTeacherIdsFromGrid(
  grid: any,
  shouldRemove: (tid: string) => boolean,
  removedIds: Set<string>
): number {
  let removedCount = 0;
  if (!grid || typeof grid !== 'object') return 0;
  for (const classId in grid) {
    if (classId === '_revisionId') continue;
    const days = grid[classId];
    if (!days || typeof days !== 'object') continue;
    for (const day in days) {
      const periods = days[day];
      if (!periods || typeof periods !== 'object') continue;
      for (const period in periods) {
        const rawSlot = periods[period];
        if (!rawSlot) continue;
        const cells = Array.isArray(rawSlot) ? rawSlot : [rawSlot];
        for (const cell of cells) {
          if (!cell || typeof cell !== 'object') continue;
          if (typeof cell.teacherId === 'string' && shouldRemove(cell.teacherId)) {
            removedIds.add(cell.teacherId);
            cell.teacherId = '';
            removedCount += 1;
          }
          if (Array.isArray(cell.teacherIds)) {
            const nextIds = cell.teacherIds.filter((tid: any) => {
              if (typeof tid === 'string' && shouldRemove(tid)) {
                removedIds.add(tid);
                removedCount += 1;
                return false;
              }
              return true;
            });
            if (nextIds.length !== cell.teacherIds.length) {
              cell.teacherIds = nextIds;
            }
          }
        }
      }
    }
  }
  return removedCount;
}

function scrubTeachersFromStore(shouldRemove: (tid: string) => boolean): TeacherScrubResult {
  const removedIds = new Set<string>();
  const now = Date.now();

  const removedFromTimetable = scrubTeacherIdsFromGrid(store.keys['ota_timetable_v2'], shouldRemove, removedIds);
  const removedFromDraft = scrubTeacherIdsFromGrid(store.keys['ota_timetable_draft_v1'], shouldRemove, removedIds);

  let removedFromJambSubjects = 0;
  const rawJambSubs = store.keys['ota_jamb_subjects_v1'];
  if (Array.isArray(rawJambSubs)) {
    for (const sub of rawJambSubs) {
      if (!sub || typeof sub !== 'object' || !Array.isArray(sub.assignedTeacherIds)) continue;
      const nextIds = sub.assignedTeacherIds.filter((tid: any) => {
        if (typeof tid === 'string' && shouldRemove(tid)) {
          removedIds.add(tid);
          removedFromJambSubjects += 1;
          return false;
        }
        return true;
      });
      if (nextIds.length !== sub.assignedTeacherIds.length) {
        sub.assignedTeacherIds = nextIds;
        sub.updatedAt = now;
      }
    }
  }

  let removedFromJambAssignments = 0;
  const rawJambAsgs = store.keys['ota_jamb_assignments_v1'];
  if (Array.isArray(rawJambAsgs)) {
    for (const asg of rawJambAsgs) {
      if (!asg || typeof asg !== 'object' || !Array.isArray(asg.teacherIds)) continue;
      const nextIds = asg.teacherIds.filter((tid: any) => {
        if (typeof tid === 'string' && shouldRemove(tid)) {
          removedIds.add(tid);
          removedFromJambAssignments += 1;
          return false;
        }
        return true;
      });
      if (nextIds.length !== asg.teacherIds.length) {
        asg.teacherIds = nextIds;
        asg.updatedAt = now;
      }
    }
  }

  const timetableChanged = removedFromTimetable > 0;
  const draftChanged = removedFromDraft > 0;
  const jambSubjectsChanged = removedFromJambSubjects > 0;
  const jambAssignmentsChanged = removedFromJambAssignments > 0;

  const changedKeys: string[] = [];
  if (timetableChanged) changedKeys.push('ota_timetable_v2');
  if (draftChanged) changedKeys.push('ota_timetable_draft_v1');
  if (jambSubjectsChanged) changedKeys.push('ota_jamb_subjects_v1');
  if (jambAssignmentsChanged) changedKeys.push('ota_jamb_assignments_v1');

  return {
    changed: changedKeys.length > 0,
    timetableChanged,
    draftChanged,
    jambSubjectsChanged,
    jambAssignmentsChanged,
    removedFromTimetable,
    removedFromDraft,
    removedFromJambSubjects,
    removedFromJambAssignments,
    removedTeacherIds: Array.from(removedIds),
    changedKeys,
  };
}

// Helper to remove any deleted teacher reference from all timetables and JAMB schedules
function scrubTeacherFromTimetable(teacherId: string): TeacherScrubResult {
  return scrubTeachersFromStore((tid) => tid === teacherId);
}

// Admin Teacher Approval Endpoint (Anti-Imposter Protection)
app.post('/api/teachers/approve', requireAdmin, async (req, res) => {
  const { teacherId, action, reason, adminName } = req.body;
  if (!teacherId || !action) {
    return res.status(400).json({ success: false, error: 'teacherId and action are required' });
  }

  // Ensure latest list from Firestore only when live listener is not already hydrated
  if (shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const remoteTeachers = await getOtaStoreDocFromFirestore('ota_teachers_v3');
      if (Array.isArray(remoteTeachers)) {
        const memList: any[] = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
        store.keys['ota_teachers_v3'] = remoteTeachers.map((rt: any) => rehydrateTeacherRecord(rt, memList));
      }
    } catch {}
  }

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  let teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) => t && t.id === teacherId);

  if (!teacher && action !== 'DELETE') {
    return res.status(404).json({ success: false, error: 'Teacher not found' });
  }

  const actor = adminName || 'School Administrator';
  let newNotif: any = null;
  let newAudit: any = null;
  let scrubResult: TeacherScrubResult | null = null;

  if (action === 'APPROVE' && teacher) {
    teacher.isApproved = true;
    teacher.approvalStatus = 'APPROVED';
    delete teacher.rejectionReason;

    newNotif = {
      id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      recipientId: teacher.id,
      title: 'Staff Verification Approved ✅',
      message: `Your faculty account has been verified by ${actor}. You now have full access to your school timetable.`,
      details: 'Anti-imposter verification successfully cleared.',
      isRead: false,
      timestamp: Date.now(),
      type: 'SUCCESS',
      category: 'SYSTEM'
    };
    newAudit = {
      id: 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      actorName: actor,
      actorRole: 'ADMIN',
      action: 'TEACHER_VERIFIED',
      details: `Approved faculty account for ${teacher.name} (@${teacher.username}).`,
      timestamp: Date.now()
    };

    const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (list: any[]) =>
      list.map((t: any) => (t && t.id === teacherId ? { ...t, isApproved: true, approvalStatus: 'APPROVED', rejectionReason: undefined } : t))
    );
    if (txTeachers) {
      store.keys['ota_teachers_v3'] = txTeachers.map((rt: any) => rehydrateTeacherRecord(rt, teacherList));
    }
  } else if (action === 'REJECT' && teacher) {
    const rejReason = reason || 'Unverified staff member / Imposter suspected';
    teacher.isApproved = false;
    teacher.approvalStatus = 'REJECTED';
    teacher.rejectionReason = rejReason;

    newAudit = {
      id: 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      actorName: actor,
      actorRole: 'ADMIN',
      action: 'TEACHER_REJECTED',
      details: `Rejected unverified account ${teacher.name} (@${teacher.username}). Reason: ${rejReason}`,
      timestamp: Date.now()
    };

    const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (list: any[]) =>
      list.map((t: any) => (t && t.id === teacherId ? { ...t, isApproved: false, approvalStatus: 'REJECTED', rejectionReason: rejReason } : t))
    );
    if (txTeachers) {
      store.keys['ota_teachers_v3'] = txTeachers.map((rt: any) => rehydrateTeacherRecord(rt, teacherList));
    }
  } else if (action === 'DELETE') {
    if (teacher) {
      newAudit = {
        id: 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        actorName: actor,
        actorRole: 'ADMIN',
        action: 'TEACHER_REJECTED',
        details: `Denied imposter and removed account ${teacher.name} (@${teacher.username}). Reason: ${reason || 'Imposter suspected'}`,
        timestamp: Date.now()
      };
    }
    delete serverVault[teacherId];
    const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (list: any[]) =>
      list.filter((t: any) => t && t.id !== teacherId)
    );
    store.keys['ota_teachers_v3'] = (txTeachers || teacherList.filter((t: any) => t && t.id !== teacherId)).map((rt: any) =>
      rehydrateTeacherRecord(rt, teacherList)
    );
    scrubResult = scrubTeacherFromTimetable(teacherId);
  }

  if (newNotif) {
    const txNotifs = await updateOtaStoreListInFirestore('ota_notifications_v2', (list: any[]) => [newNotif, ...list].slice(0, 300));
    if (txNotifs) store.keys['ota_notifications_v2'] = txNotifs;
  }
  if (newAudit) {
    const txLogs = await updateOtaStoreListInFirestore('ota_audit_logs_v1', (list: any[]) => [newAudit, ...list].slice(0, 500));
    if (txLogs) store.keys['ota_audit_logs_v1'] = txLogs;
  }
  if (action === 'DELETE') {
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
    if (scrubResult?.changed) {
      for (const sKey of scrubResult.changedKeys) {
        await syncOtaStoreDocToFirestore(sKey, store.keys[sKey]);
      }
    }
  }

  let autoBindResult = { publishedBoundCount: 0, draftBoundCount: 0, totalBoundCount: 0, changedKeys: {} as Record<string, any> };
  if (action === 'APPROVE' && teacher) {
    const approvedList = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : teacherList;
    const updatedTeacherObj = approvedList.find((t: any) => t && t.id === teacherId) || teacher;
    autoBindResult = await autoBindTeacherToActiveTimetables(updatedTeacherObj);
  }

  store.version = Date.now();
  const sanitized = getSanitizedKeys('ADMIN');
  const scrubbedChangedKeys: Record<string, any> = {};
  if (scrubResult?.changed) {
    for (const sKey of scrubResult.changedKeys) {
      scrubbedChangedKeys[sKey] = sanitized[sKey];
    }
  }

  broadcastToClients('update', {
    version: store.version,
    key: 'ota_teachers_v3',
    item_id: teacherId,
    isDelete: action === 'DELETE',
    data: action === 'DELETE' ? null : sanitizeTeacherRecord(teacher, false),
    changedKeys: {
      ota_teachers_v3: sanitized['ota_teachers_v3'],
      ota_notifications_v2: sanitized['ota_notifications_v2'],
      ota_audit_logs_v1: sanitized['ota_audit_logs_v1'],
      ...scrubbedChangedKeys,
      ...autoBindResult.changedKeys
    }
  });

  // Dispatch email notification to teacher on approval or rejection (non-blocking)
  if ((action === 'APPROVE' || action === 'REJECT') && teacher) {
    const recipientEmail = typeof teacher.contactEmail === 'string' ? teacher.contactEmail.trim().toLowerCase() : '';
    const optedOut = teacher.preferences?.emailNotifications === false;
    if (recipientEmail && isValidEmailAddress(recipientEmail) && !optedOut) {
      const emailTitle = action === 'APPROVE'
        ? 'Your Faculty Account Has Been Approved'
        : 'Update on Your Faculty Account';
      const emailBody = action === 'APPROVE'
        ? `Hello ${teacher.name || 'Teacher'}, your faculty account has been approved by ${actor}. You can now sign in and view your school timetable.`
        : `Hello ${teacher.name || 'Teacher'}, your faculty account could not be approved by ${actor}. Reason: ${reason || 'Please contact school administration.'}`;
      const htmlContent = buildEmailTemplate({
        title: emailTitle,
        preheader: emailBody.substring(0, 100),
        accentColor: action === 'APPROVE' ? '#059669' : '#dc2626',
        badgeText: action === 'APPROVE' ? 'APPROVED' : 'ACCOUNT UPDATE',
        heroTitle: emailTitle,
        mainContentHtml: `<p style="font-size: 14px; color: #334155; line-height: 1.65; margin: 0;">${escapeEmailHtml(emailBody)}</p>`,
        footerNote: 'You received this update from your school timetable administrator.'
      });
      sendEmailMessage({
        to: recipientEmail,
        subject: emailTitle,
        text: emailBody,
        html: htmlContent,
        fromName: 'Pentric Notification'
      }).catch((err: any) => {
        console.warn('[Email] Teacher approval email skipped:', err?.message || err);
      });
    }
  }

  return res.json({
    success: true,
    teacher: action === 'DELETE' ? null : sanitizeTeacherRecord(teacher, false),
    autoBoundCount: autoBindResult.publishedBoundCount
  });
});

// Permanent Delete Teacher Endpoint (Ensures Teacher Stays Deleted Across All Devices)
app.delete('/api/teachers/:id', requireAdmin, async (req, res) => {
  const teacherId: string = typeof req.params.id === 'string' ? req.params.id : (Array.isArray(req.params.id) ? (req.params.id[0] || '') : '');
  if (!teacherId) {
    return res.status(400).json({ success: false, error: 'teacherId parameter is required' });
  }

  delete serverVault[teacherId];
  const prevTeachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
  const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (list: any[]) =>
    list.filter((t: any) => t && t.id !== teacherId)
  );
  store.keys['ota_teachers_v3'] = (txTeachers || prevTeachers.filter((t: any) => t && t.id !== teacherId)).map((rt: any) =>
    rehydrateTeacherRecord(rt, prevTeachers)
  );

  const scrubResult = scrubTeacherFromTimetable(teacherId);

  const txAbsences = await updateOtaStoreListInFirestore('ota_absences_v1', (list: any[]) =>
    list.filter((a: any) => a && a.teacherId !== teacherId)
  );
  if (txAbsences) store.keys['ota_absences_v1'] = txAbsences;

  const txRequests = await updateOtaStoreListInFirestore('ota_requests_v2', (list: any[]) =>
    list.filter((r: any) => r && r.teacherId !== teacherId && r.senderId !== teacherId && r.targetTeacherId !== teacherId)
  );
  if (txRequests) store.keys['ota_requests_v2'] = txRequests;

  await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
  for (const sKey of scrubResult.changedKeys) {
    await syncOtaStoreDocToFirestore(sKey, store.keys[sKey]);
  }

  store.version = Date.now();
  const sanitized = getSanitizedKeys('ADMIN');
  const scrubbedChangedKeys: Record<string, any> = {};
  for (const sKey of scrubResult.changedKeys) {
    scrubbedChangedKeys[sKey] = sanitized[sKey];
  }

  // Broadcast deletion to all connected clients immediately
  broadcastToClients('update', {
    version: store.version,
    key: 'ota_teachers_v3',
    item_id: teacherId,
    isDelete: true,
    data: null,
    changedKeys: {
      ota_teachers_v3: sanitized['ota_teachers_v3'],
      ota_absences_v1: sanitized['ota_absences_v1'],
      ota_requests_v2: sanitized['ota_requests_v2'],
      ...scrubbedChangedKeys
    }
  });

  console.log(`[Teacher Deleted] Permanent deletion completed for teacher ID ${teacherId}`);
  return res.json({ success: true, teacherId, message: 'Teacher permanently removed from faculty and timetable.' });
});

// Clear All Teachers Endpoint
app.post('/api/teachers/clear-all', requireAdmin, async (req, res) => {
  store.keys['ota_teachers_v3'] = [];
  store.keys['ota_pending_verifications_v1'] = [];

  // Scrub all non-system teacher assignments from published/draft timetables and JAMB schedules
  const scrubResult = scrubTeachersFromStore((tid) => !isPlaceholderOrSystemTeacherId(tid));

  // Clear teacher credentials from serverVault
  for (const vKey of Object.keys(serverVault)) {
    if (serverVault[vKey]?.role === 'TEACHER') {
      delete serverVault[vKey];
    }
  }

  store.version = Date.now();

  try {
    await syncTeachersAndVaultToFirestore([]);
    await syncOtaStoreDocToFirestore('ota_pending_verifications_v1', []);
    for (const sKey of scrubResult.changedKeys) {
      await syncOtaStoreDocToFirestore(sKey, store.keys[sKey]);
    }
  } catch (err) {}

  const sanitized = getSanitizedKeys('ADMIN');
  const scrubbedChangedKeys: Record<string, any> = {};
  for (const sKey of scrubResult.changedKeys) {
    scrubbedChangedKeys[sKey] = sanitized[sKey];
  }

  broadcastToClients('update', {
    version: store.version,
    key: 'ota_teachers_v3',
    changedKeys: {
      ota_teachers_v3: [],
      ota_pending_verifications_v1: [],
      ...scrubbedChangedKeys
    }
  });

  console.log('[Teachers] Clear all completed: all faculty records, pending verifications, and schedule teacher links wiped.');
  return res.json({
    success: true,
    removedFromTimetable: scrubResult.removedFromTimetable,
    removedFromDraft: scrubResult.removedFromDraft,
    removedFromJambSubjects: scrubResult.removedFromJambSubjects,
    removedFromJambAssignments: scrubResult.removedFromJambAssignments,
    message: 'All teachers and pending verifications successfully cleared.'
  });
});

// Cleanup orphaned/deleted teacher IDs left behind in JAMB subjects, JAMB lessons, or timetables
app.post('/api/jamb/cleanup-orphaned-teachers', requireAdmin, async (_req, res) => {
  if (storeHydrationState !== 'hydrated') {
    return res.status(503).json({
      success: false,
      dbUnavailable: true,
      error: getDbUnavailableMessage(storeHydrationState === 'failed_quota' || getFirestoreHealthState().quotaExceeded)
    });
  }
  const rawTeachers = store.keys['ota_teachers_v3'];
  if (!Array.isArray(rawTeachers)) {
    return res.status(409).json({
      success: false,
      error: 'Teachers list is not ready for cleanup yet.'
    });
  }

  const knownTeacherIds = new Set(
    rawTeachers.filter((t: any) => t && typeof t.id === 'string' && t.id.trim()).map((t: any) => t.id.trim())
  );

  const scrubResult = scrubTeachersFromStore(
    (tid) => !isPlaceholderOrSystemTeacherId(tid) && !knownTeacherIds.has(tid.trim())
  );

  if (scrubResult.changed) {
    store.version = Date.now();
    for (const sKey of scrubResult.changedKeys) {
      await syncOtaStoreDocToFirestore(sKey, store.keys[sKey]);
    }
    const sanitized = getSanitizedKeys('ADMIN');
    const broadcastKeys: Record<string, any> = {};
    for (const sKey of scrubResult.changedKeys) {
      broadcastKeys[sKey] = sanitized[sKey];
    }
    broadcastToClients('update', {
      version: store.version,
      changedKeys: broadcastKeys
    });
  }

  return res.json({
    success: true,
    removedFromTimetable: scrubResult.removedFromTimetable,
    removedFromDraft: scrubResult.removedFromDraft,
    removedFromJambSubjects: scrubResult.removedFromJambSubjects,
    removedFromJambAssignments: scrubResult.removedFromJambAssignments,
    removedTeacherIds: scrubResult.removedTeacherIds,
    changedKeys: scrubResult.changedKeys
  });
});

// Dedicated Teacher Profile & Picture Update Endpoint
app.post('/api/teachers/:id/profile', requireAuth, async (req, res) => {
  const teacherId = req.params.id;
  const authUser = (req as any).user;
  if (authUser.role !== 'ADMIN' && authUser.id !== teacherId) {
    return res.status(403).json({ success: false, error: 'Forbidden: You can only update your own teacher profile' });
  }
  const { profilePicture, bio, contactEmail, contactPhone, isCompleted, assignedClasses, subjectsTaught, classSubjects, availability, name, uiTheme } = req.body;
  const ALLOWED_THEMES = ['white_blue', 'obsidian_purple', 'midnight_cyan', 'lavender_mist', 'emerald_mint', 'rose_quartz', 'amber_ivory'];

  const teachersObj = store.keys['ota_teachers_v3'] || [];
  let teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  let teacher = teacherList.find((t: any) => t && t.id === teacherId);

  if (!teacher) {
    if (authUser.role !== 'ADMIN') {
      return res.status(404).json({ success: false, error: 'Teacher account not found' });
    }
    teacher = {
      id: teacherId,
      name: name || 'Teacher',
      username: teacherId,
      subjectsTaught: subjectsTaught || [],
      assignedClasses: assignedClasses || [],
      ...(classSubjects && typeof classSubjects === 'object' ? { classSubjects } : {}),
      availability: availability || {},
      approvalStatus: 'APPROVED',
      isApproved: true,
      isCompleted: isCompleted ?? true,
      ...(typeof uiTheme === 'string' && ALLOWED_THEMES.includes(uiTheme) ? { uiTheme } : {})
    };
    teacherList.push(teacher);
  }

  if (profilePicture !== undefined) {
    if (typeof profilePicture === 'string' && profilePicture.length > MAX_PROFILE_PICTURE_CHARS) {
      return res.status(400).json({ success: false, error: 'Profile image exceeds safe 100KB limit. Please upload a smaller or compressed photo.' });
    }
    teacher.profilePicture = profilePicture;
  }
  if (bio !== undefined) teacher.bio = bio;
  if (contactEmail !== undefined) teacher.contactEmail = contactEmail;
  if (contactPhone !== undefined) teacher.contactPhone = contactPhone;
  if (name !== undefined) teacher.name = name;
  if (isCompleted !== undefined) teacher.isCompleted = isCompleted;
  if (assignedClasses !== undefined) teacher.assignedClasses = assignedClasses;
  if (subjectsTaught !== undefined) teacher.subjectsTaught = subjectsTaught;
  if (classSubjects !== undefined && typeof classSubjects === 'object') teacher.classSubjects = classSubjects;
  if (availability !== undefined) teacher.availability = availability;
  if (typeof uiTheme === 'string' && ALLOWED_THEMES.includes(uiTheme)) {
    teacher.uiTheme = uiTheme;
  }
  teacher.updatedAt = Date.now();

  const cleanUpdate = sanitizeTeacherRecord(teacher, false);
  const txTeachers = await updateOtaStoreListInFirestore('ota_teachers_v3', (list: any[]) => {
    const idx = list.findIndex((t: any) => t && t.id === teacherId);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...cleanUpdate };
    } else {
      list.push(cleanUpdate);
    }
    return list;
  });

  if (txTeachers) {
    store.keys['ota_teachers_v3'] = txTeachers.map((rt: any) => rehydrateTeacherRecord(rt, teacherList));
  } else {
    store.keys['ota_teachers_v3'] = teacherList;
  }

  // Auto-bind newly completed/updated teacher portfolio and unbind removed classes/subjects
  const portfolioChanged =
    assignedClasses !== undefined || classSubjects !== undefined || subjectsTaught !== undefined;
  const activeTeachersList = Array.isArray(store.keys['ota_teachers_v3'])
    ? store.keys['ota_teachers_v3']
    : teacherList;
  const bindRes = await autoBindTeacherToActiveTimetables(teacher, {
    unbindRemovedSlots: portfolioChanged,
    requireNonEmptyClasses: assignedClasses === undefined,
    allTeachers: activeTeachersList
  });

  store.version = Date.now();
  const sanitized = getSanitizedKeys('ADMIN');

  broadcastToClients('update', {
    version: store.version,
    key: 'ota_teachers_v3',
    item_id: teacherId,
    data: cleanUpdate,
    changedKeys: {
      ota_teachers_v3: sanitized['ota_teachers_v3'],
      ...bindRes.changedKeys
    }
  });

  return res.json({
    success: true,
    teacher: cleanUpdate,
    version: store.version,
    autoBoundCount: bindRes.publishedBoundCount,
    unboundCount: bindRes.publishedUnboundCount,
    ...(bindRes.changedKeys['ota_timetable_v2'] ? { timetable: bindRes.changedKeys['ota_timetable_v2'] } : {}),
    ...(bindRes.changedKeys['ota_timetable_draft_v1'] ? { draftTimetable: bindRes.changedKeys['ota_timetable_draft_v1'] } : {})
  });
});

// --- ADMIN VERIFICATION HELPER ---
function verifyAdminRequest(req: express.Request, bodyPasskey?: string): { isAdmin: boolean; admin?: any; error?: string } {
  // 1. Check Bearer JWT token
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const decoded: any = jwt.verify(token, JWT_SECRET);
      if (decoded && decoded.role === 'ADMIN') {
        const adminsObj = store.keys['ota_admins'] || {};
        const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
        const admin = adminList.find((a: any) => a && (a.id === decoded.id || a.username === decoded.username));
        return { isAdmin: true, admin: admin || decoded };
      }
    } catch {}
  }

  // 2. Check admin credentials in body
  const adminUsername = req.body.adminUsername || req.body.username;
  const adminPassword = req.body.adminPassword || req.body.password;

  if (adminUsername && adminPassword) {
    const cleanUser = String(adminUsername).trim().toLowerCase();
    const rawPass = typeof adminPassword === 'string' ? adminPassword : String(adminPassword);
    const adminsObj = store.keys['ota_admins'] || {};
    const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
    const matchedAdmin = adminList.find((a: any) => {
      if (!a) return false;
      const u = (a.username || '').toLowerCase();
      const em = (a.adminEmail || a.email || '').toLowerCase();
      return u === cleanUser || em === cleanUser;
    });
    if (matchedAdmin) {
      const stored = matchedAdmin.password || serverVault[matchedAdmin.id]?.passwordHash || '';
      let match = false;
      if (/^\$2[aby]\$/.test(stored)) {
        try {
          match = bcrypt.compareSync(rawPass, stored) || (rawPass !== rawPass.trim() && bcrypt.compareSync(rawPass.trim(), stored));
        } catch {}
      } else {
        match = rawPass === stored || (rawPass !== rawPass.trim() && rawPass.trim() === stored);
      }
      if (match) {
        return { isAdmin: true, admin: matchedAdmin };
      }
    }
  }

  // 3. Check super-admin passkey if supplied
  if (bodyPasskey && typeof bodyPasskey === 'string') {
    const cleanPasskey = bodyPasskey.trim();
    const adminsObj = store.keys['ota_admins'] || {};
    const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
    const superAdmin = adminList.find((a: any) => a && (a.tier === 'SUPER_ADMIN' || a.id === 'admin1' || a.username === 'admin'));
    if (superAdmin) {
      const stored = superAdmin.password || serverVault[superAdmin.id]?.passwordHash || '';
      let match = false;
      if (/^\$2[aby]\$/.test(stored)) {
        try {
          match = bcrypt.compareSync(bodyPasskey, stored) || (bodyPasskey !== cleanPasskey && bcrypt.compareSync(cleanPasskey, stored));
        } catch {}
      } else {
        match = bodyPasskey === stored || cleanPasskey === stored;
      }
      if (match) {
        return { isAdmin: true, admin: superAdmin };
      }
    }
  }

  return { isAdmin: false, error: 'Administrative Authorization Required.' };
}

// Schools API - Public Read for School Portal Lookup
app.get('/api/schools', (req, res) => {
  const schools = store.keys['ota_schools_v1'] || [];
  const list = Array.isArray(schools) ? schools : Object.values(schools);
  // Ensure no dummy schools leak
  const validSchools = list.filter((s: any) => s && (s.id === 'ota_total_academy' || (typeof s.id === 'string' && s.id.startsWith('sch_'))));
  res.json({ success: true, schools: validSchools });
});

// Extremely Secure Admin School Manual Registration
app.post('/api/schools', async (req, res) => {
  const { name, code, motto, address, themeColor, adminEmail, adminPhone, accreditationNumber, adminUsername, adminPassword, adminPasskey } = req.body;
  
  // 1. Administrator Authorization Check
  const authResult = verifyAdminRequest(req, adminPasskey || adminPassword);
  if (!authResult.isAdmin) {
    return res.status(403).json({ success: false, error: authResult.error || 'Administrative Authorization Required.' });
  }

  // 2. Strict Input Validation & Sanitization
  if (!name || typeof name !== 'string' || name.trim().length < 2) {
    return res.status(400).json({ success: false, error: 'School name must be at least 2 characters long.' });
  }

  const cleanName = name.trim().replace(/<[^>]*>?/gm, ''); // Strip any HTML/tags
  if (cleanName.length > 100) {
    return res.status(400).json({ success: false, error: 'School name exceeds maximum length of 100 characters.' });
  }

  const rawCode = (code && typeof code === 'string' ? code : cleanName.substring(0, 4)).trim().toUpperCase();
  const cleanCode = rawCode.replace(/[^A-Z0-9_-]/g, '');
  if (cleanCode.length < 2 || cleanCode.length > 10) {
    return res.status(400).json({ success: false, error: 'School code must be between 2 and 10 alphanumeric characters (e.g., OTA, CKC).' });
  }

  // 3. Collision & Duplicate Check
  const existingSchools = store.keys['ota_schools_v1'] || [];
  const schoolList: any[] = Array.isArray(existingSchools) ? existingSchools : Object.values(existingSchools);
  const isDuplicate = schoolList.some((s: any) => {
    if (!s) return false;
    const sameName = (s.name || '').trim().toLowerCase() === cleanName.toLowerCase();
    const sameCode = (s.code || '').trim().toUpperCase() === cleanCode;
    return sameName || sameCode;
  });

  if (isDuplicate) {
    return res.status(409).json({ success: false, error: `An institution with name "${cleanName}" or code "${cleanCode}" is already registered.` });
  }

  // 4. Sanitize Metadata
  const cleanMotto = motto && typeof motto === 'string' ? motto.trim().replace(/<[^>]*>?/gm, '').substring(0, 200) : 'Excellence in Learning & Character';
  const cleanAddress = address && typeof address === 'string' ? address.trim().replace(/<[^>]*>?/gm, '').substring(0, 250) : 'Campus Location';
  const cleanColor = themeColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(themeColor.trim()) ? themeColor.trim() : '#2563eb';
  const cleanEmail = adminEmail && typeof adminEmail === 'string' ? adminEmail.trim().toLowerCase().substring(0, 120) : '';
  const cleanPhone = adminPhone && typeof adminPhone === 'string' ? adminPhone.trim().substring(0, 30) : '';
  const cleanAccreditation = accreditationNumber && typeof accreditationNumber === 'string' ? accreditationNumber.trim().substring(0, 60) : `REG-${Date.now().toString(36).toUpperCase()}`;

  // 5. Construct Clean School Document (Zero default data pre-population!)
  const schoolId = 'sch_' + cleanCode.toLowerCase() + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6);
  const registeringAdmin = authResult.admin?.name || authResult.admin?.username || 'Super Admin';

  const newSchool = {
    id: schoolId,
    name: cleanName,
    shortName: cleanName.length > 28 ? cleanName.substring(0, 25) + '...' : cleanName,
    code: cleanCode,
    motto: cleanMotto,
    address: cleanAddress,
    themeColor: cleanColor,
    adminEmail: cleanEmail,
    adminPhone: cleanPhone,
    accreditationNumber: cleanAccreditation,
    registeredBy: registeringAdmin,
    registeredAt: Date.now(),
    isOta: false,
    isDefault: false,
    status: 'ACTIVE',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  // 6 & 7. Persist atomically in memory and Firebase Firestore (zero pre-populated mock data)
  const cleanNewAdminUser = typeof adminUsername === 'string' ? adminUsername.trim().toLowerCase() : '';
  const adminsExistingRaw = store.keys['ota_admins'] || [];
  const adminsExistingList: any[] = Array.isArray(adminsExistingRaw) ? adminsExistingRaw : Object.values(adminsExistingRaw);
  const adminUsernameAlreadyExists = cleanNewAdminUser
    ? adminsExistingList.some((a: any) => a && (a.username || '').toLowerCase() === cleanNewAdminUser)
    : false;
  let newAdminRecord: any = null;

  if (cleanNewAdminUser && !adminUsernameAlreadyExists && typeof adminPassword !== 'undefined' && String(adminPassword).length >= 4) {
    const rawAdminPass = typeof adminPassword === 'string' ? adminPassword : String(adminPassword);
    const newAdminId = 'adm_' + cleanCode.toLowerCase() + '_' + Date.now().toString(36);
    newAdminRecord = {
      id: newAdminId,
      username: cleanNewAdminUser,
      password: bcrypt.hashSync(rawAdminPass, 10),
      recoveryCode: crypto.randomBytes(4).toString('hex').toUpperCase(),
      name: `${cleanName} Administrator`,
      role: 'ADMIN',
      tier: 'ADMIN',
      schoolId: schoolId,
      registeredAt: Date.now()
    };
    upsertServerVaultEntry(newAdminRecord, 'ADMIN');
  }

  const txSchools = await updateOtaStoreListInFirestore('ota_schools_v1', (list: any[]) => [
    ...list.filter((s: any) => s && s.id !== schoolId),
    newSchool
  ]);
  if (txSchools) {
    store.keys['ota_schools_v1'] = txSchools;
  } else {
    if (!Array.isArray(store.keys['ota_schools_v1'])) store.keys['ota_schools_v1'] = schoolList;
    store.keys['ota_schools_v1'].push(newSchool);
  }

  if (newAdminRecord) {
    const txAdmins = await updateOtaStoreListInFirestore('ota_admins', (list: any[]) => [
      ...list.filter((a: any) => a && a.id !== newAdminRecord.id),
      sanitizeAdminRecord(newAdminRecord)
    ]);
    if (txAdmins) {
      store.keys['ota_admins'] = txAdmins.map((ra: any) =>
        ra.id === newAdminRecord.id ? newAdminRecord : rehydrateAdminRecord(ra, adminsExistingList)
      );
    } else {
      if (!Array.isArray(store.keys['ota_admins'])) store.keys['ota_admins'] = adminsExistingList;
      store.keys['ota_admins'].push(newAdminRecord);
    }
  }

  try {
    await syncSchoolDocToFirestore(newSchool);
    if (newAdminRecord) {
      await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
    }
    console.log(`[Firestore Secure Sync] Manually registered institution "${cleanName}" (${newSchool.id}) saved to Firestore.`);
  } catch (fsErr) {
    console.warn('[Firestore Secure Sync] School save error:', fsErr);
  }

  // 8. Security Audit Trail
  const auditLog = {
    id: 'audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
    actorName: registeringAdmin,
    actorRole: 'ADMIN',
    action: 'MANUAL_SCHOOL_REGISTERED',
    details: `Administrator manually registered new institution: ${cleanName} [Code: ${cleanCode}, Accreditation: ${cleanAccreditation}]. Zero default data pre-population policy enforced.`,
    timestamp: Date.now()
  };
  const txLogs = await updateOtaStoreListInFirestore('ota_audit_logs_v1', (list: any[]) => [auditLog, ...list].slice(0, 500));
  if (txLogs) {
    store.keys['ota_audit_logs_v1'] = txLogs;
  } else {
    if (!store.keys['ota_audit_logs_v1']) store.keys['ota_audit_logs_v1'] = [];
    if (Array.isArray(store.keys['ota_audit_logs_v1'])) {
      store.keys['ota_audit_logs_v1'].unshift(auditLog);
    } else {
      store.keys['ota_audit_logs_v1'][auditLog.id] = auditLog;
    }
  }

  store.version = Date.now();

  // 9. Real-Time Multi-Device Broadcast
  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_schools_v1: store.keys['ota_schools_v1'],
      ota_audit_logs_v1: store.keys['ota_audit_logs_v1']
    }
  });

  return res.json({ 
    success: true, 
    school: newSchool, 
    message: `Institution "${cleanName}" successfully registered by administrator. Database maintained with zero pre-populated dummy data.` 
  });
});

// Delete / Archive School Endpoint (Strict Admin Only)
app.delete('/api/schools/:id', async (req, res) => {
  const authResult = verifyAdminRequest(req, req.body.adminPasskey);
  if (!authResult.isAdmin) {
    return res.status(403).json({ success: false, error: 'Administrative Authorization Required.' });
  }

  const { id } = req.params;
  if (!id || id === 'ota_total_academy') {
    return res.status(400).json({ success: false, error: 'Cannot delete default founding institution (OTA Total Academy).' });
  }

  const existingSchools = store.keys['ota_schools_v1'] || [];
  let schoolList: any[] = Array.isArray(existingSchools) ? existingSchools : Object.values(existingSchools);
  const target = schoolList.find((s: any) => s && s.id === id);

  if (!target) {
    return res.status(404).json({ success: false, error: 'School not found.' });
  }

  const txSchools = await updateOtaStoreListInFirestore('ota_schools_v1', (list: any[]) =>
    list.filter((s: any) => s && s.id !== id)
  );
  if (txSchools) {
    store.keys['ota_schools_v1'] = txSchools;
  } else if (Array.isArray(store.keys['ota_schools_v1'])) {
    store.keys['ota_schools_v1'] = store.keys['ota_schools_v1'].filter((s: any) => s && s.id !== id);
  } else {
    delete store.keys['ota_schools_v1'][id];
  }

  try {
    await deleteSchoolDocFromFirestore(id);
  } catch (fsErr) {
    console.info('[Firestore] Cloud sync school deletion handled for ID:', id);
  }

  store.version = Date.now();

  broadcastToClients('update', {
    version: store.version,
    keys: getSanitizedKeys('ADMIN')
  });

  return res.json({ success: true, message: `Institution ${target.name} removed.` });
});

// Change Password Route (Strictly Authenticated & Role-Enforced)
app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const decoded = (req as any).user;

  const { oldPassword, newPassword, adminId, role } = req.body;
  if (typeof newPassword === 'undefined' || String(newPassword).length < 4) {
    return res.status(400).json({ success: false, error: 'New password must be at least 4 characters long' });
  }

  const rawNewPass = typeof newPassword === 'string' ? newPassword : String(newPassword);
  const rawOldPass = typeof oldPassword === 'string' ? oldPassword : (oldPassword ? String(oldPassword) : undefined);

  // 1. Admin Password Change (Admin role only)
  const isAdminRequest = decoded.role === 'ADMIN' && role !== 'TEACHER';
  if (isAdminRequest) {
    const adminsObj = store.keys['ota_admins'] || {};
    const adminList = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
    const targetId = adminId || decoded.id || 'admin1';
    if (adminId && adminId !== decoded.id && decoded.tier !== 'SUPER_ADMIN') {
      return res.status(403).json({ success: false, error: 'Forbidden: Only Super Admins can change another admin password.' });
    }
    const admin = adminList.find((a: any) => a && (a.id === targetId || a.username === targetId));
    if (admin) {
      if (rawOldPass) {
        let oldMatch = false;
        if (/^\$2[aby]\$/.test(admin.password)) {
          try {
            oldMatch = bcrypt.compareSync(rawOldPass, admin.password) || (rawOldPass !== rawOldPass.trim() && bcrypt.compareSync(rawOldPass.trim(), admin.password));
          } catch {}
        } else {
          oldMatch = rawOldPass === admin.password || (rawOldPass !== rawOldPass.trim() && rawOldPass.trim() === admin.password);
        }
        if (!oldMatch) {
          return res.status(400).json({ success: false, error: 'Current password does not match' });
        }
      }
      admin.password = bcrypt.hashSync(rawNewPass, 10);
      admin.mustChangePassword = false;
      upsertServerVaultEntry(admin, 'ADMIN');
      store.version = Date.now();
      const sanitizedAdmins = getSanitizedKeys('ADMIN')['ota_admins'];
      broadcastToClients('update', { version: store.version, key: 'ota_admins', changedKeys: { ota_admins: sanitizedAdmins } });
      try {
        await Promise.all([
          syncOtaStoreDocToFirestore('ota_admins', sanitizedAdmins),
          syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault))
        ]);
      } catch {}
      return res.json({ success: true, message: 'Administrator password updated successfully' });
    }
  }

  // 2. Teacher Password Change (Self-only for teachers, or Admin-initiated)
  if (decoded.role === 'TEACHER' && (role === 'ADMIN' || adminId)) {
    return res.status(403).json({ success: false, error: 'Forbidden: Teachers cannot modify administrator passwords.' });
  }
  if (decoded.role === 'TEACHER' || (decoded.role === 'ADMIN' && role === 'TEACHER' && (req.body.id || req.body.teacherId))) {
    const teachersObj = store.keys['ota_teachers_v3'] || {};
    const teacherList = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
    const requestedTeacherId = req.body.id || req.body.teacherId;
    const targetId = decoded.role === 'TEACHER' ? (requestedTeacherId || decoded.id) : requestedTeacherId;
    if (decoded.role === 'TEACHER' && targetId !== decoded.id) {
      return res.status(403).json({ success: false, error: 'Forbidden: You can only update your own password.' });
    }
    const teacher = teacherList.find((t: any) => t && t.id === targetId);
    if (teacher) {
      const existingCred = teacher.password || serverVault[teacher.id]?.passwordHash;
      if (decoded.role === 'TEACHER' && existingCred) {
        if (!rawOldPass) {
          return res.status(400).json({ success: false, error: 'Current password is required.' });
        }
        let oldMatch = false;
        if (/^\$2[aby]\$/.test(existingCred)) {
          try {
            oldMatch = bcrypt.compareSync(rawOldPass, existingCred) || (rawOldPass !== rawOldPass.trim() && bcrypt.compareSync(rawOldPass.trim(), existingCred));
          } catch {}
        } else {
          oldMatch = rawOldPass === existingCred || (rawOldPass !== rawOldPass.trim() && rawOldPass.trim() === existingCred);
        }
        if (!oldMatch) {
          return res.status(400).json({ success: false, error: 'Current password does not match' });
        }
      }
      teacher.password = bcrypt.hashSync(rawNewPass, 10);
      teacher.mustChangePassword = false;
      teacher.updatedAt = Date.now();
      upsertServerVaultEntry(teacher, 'TEACHER');
      store.version = Date.now();
      const sanitizedTeachers = getSanitizedKeys('ADMIN')['ota_teachers_v3'];
      broadcastToClients('update', { version: store.version, key: 'ota_teachers_v3', changedKeys: { ota_teachers_v3: sanitizedTeachers } });
      try {
        await syncTeachersAndVaultToFirestore();
      } catch {}
      return res.json({ success: true, message: 'Password updated successfully' });
    }
  }

  return res.status(404).json({ success: false, error: 'User not found' });
});

// Teacher JAMB Subject Selection Route (Strictly Authenticated & Self/Admin-Enforced)
app.post('/api/teachers/:id/jamb-subjects', requireAuth, async (req, res) => {
  const decoded = (req as any).user;
  const targetTeacherId = String(req.params.id || '').trim();
  if (!targetTeacherId) {
    return res.status(400).json({ success: false, error: 'Teacher ID is required.' });
  }
  if (decoded.role !== 'ADMIN' && !(decoded.role === 'TEACHER' && decoded.id === targetTeacherId)) {
    return res.status(403).json({ success: false, error: 'Forbidden: You can only update your own JAMB subject selections.' });
  }

  const rawSelection = req.body?.jambSubjectIds;
  if (!Array.isArray(rawSelection)) {
    return res.status(400).json({ success: false, error: 'jambSubjectIds must be an array.' });
  }
  if (rawSelection.length > 200 || rawSelection.some((item: any) => typeof item !== 'string')) {
    return res.status(400).json({ success: false, error: 'Invalid JAMB subject selection payload.' });
  }

  const teachersRaw = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersRaw) ? teachersRaw : Object.values(teachersRaw);
  const teacherIdx = teacherList.findIndex((t: any) => t && t.id === targetTeacherId);
  if (teacherIdx === -1) {
    return res.status(404).json({ success: false, error: 'Teacher account not found.' });
  }

  const rawJambSubjects = store.keys['ota_jamb_subjects_v1'] || [];
  const normalizedSubjects = (Array.isArray(rawJambSubjects) ? rawJambSubjects : Object.values(rawJambSubjects))
    .map((s: any) => normalizeJambSubject(s))
    .filter((s: any) => Boolean(s));

  const now = Date.now();
  const membership = syncTeacherJambSubjectMembership({
    teacherId: targetTeacherId,
    selectedSubjectIds: rawSelection,
    jambSubjects: normalizedSubjects,
    now,
  });

  if (membership.invalidIds.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'One or more selected JAMB subjects are no longer available. Please refresh and try again.',
    });
  }

  const prevTeacher = teacherList[teacherIdx];
  const prevIds: string[] = Array.isArray(prevTeacher.jambSubjectIds) ? prevTeacher.jambSubjectIds : [];
  const prevCombinedIds = new Set<string>(prevIds);
  for (const sub of normalizedSubjects) {
    if (Array.isArray(sub.assignedTeacherIds) && sub.assignedTeacherIds.includes(targetTeacherId)) {
      prevCombinedIds.add(sub.id);
    }
  }
  const deselectedSubjectIds = Array.from(prevCombinedIds).filter(
    (id) => !membership.selectedIds.includes(id)
  );
  const teacherIdsChanged =
    prevIds.length !== membership.selectedIds.length ||
    membership.selectedIds.some((id) => !prevIds.includes(id));

  const nextTeacher = {
    ...prevTeacher,
    jambSubjectIds: membership.selectedIds,
    updatedAt: teacherIdsChanged || membership.changedCount > 0 ? now : prevTeacher.updatedAt,
  };
  const nextTeacherList = [...teacherList];
  nextTeacherList[teacherIdx] = nextTeacher;

  // Sync existing JAMB lessons so lessons created before the teacher picked this subject
  // appear on their personal timetable immediately (with genuine teacher clash protection).
  const rawJambAssignments = store.keys['ota_jamb_assignments_v1'] || [];
  const normalizedAssignments = (Array.isArray(rawJambAssignments) ? rawJambAssignments : Object.values(rawJambAssignments))
    .map((a: any) => normalizeJambAssignment(a))
    .filter((a: any) => Boolean(a));
  const jambConfig = normalizeJambConfig(store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG);
  const classesRaw = store.keys['ota_classes'] || [];
  const classList = Array.isArray(classesRaw) ? classesRaw : Object.values(classesRaw);

  const assignmentSync = syncTeacherAssignmentsForSelection({
    teacherId: targetTeacherId,
    addForSubjectIds: membership.selectedIds,
    removeForSubjectIds: deselectedSubjectIds,
    assignments: normalizedAssignments,
    jambSubjects: membership.updatedSubjects,
    config: jambConfig,
    regularGrid: store.keys['ota_timetable_v2'],
    classes: classList,
    teachers: nextTeacherList,
    now,
  });

  store.keys['ota_jamb_subjects_v1'] = membership.updatedSubjects;
  store.keys['ota_teachers_v3'] = nextTeacherList;
  if (assignmentSync.changedCount > 0) {
    store.keys['ota_jamb_assignments_v1'] = assignmentSync.updatedAssignments;
  }
  store.version = now;

  try {
    const writes: Promise<any>[] = [
      syncOtaStoreDocToFirestore('ota_jamb_subjects_v1', membership.updatedSubjects),
      syncTeachersAndVaultToFirestore(nextTeacherList),
    ];
    if (assignmentSync.changedCount > 0) {
      writes.push(syncOtaStoreDocToFirestore('ota_jamb_assignments_v1', assignmentSync.updatedAssignments));
    }
    await Promise.all(writes);
  } catch (err: any) {
    console.error('[JAMB] Failed to persist teacher JAMB subject selection:', err?.message || err);
    return res.status(500).json({ success: false, error: 'Could not save JAMB subject selection right now. Please try again.' });
  }

  const sanitizedTeachers = getSanitizedKeys('ADMIN')['ota_teachers_v3'];
  const changedKeysPayload: Record<string, any> = {
    ota_jamb_subjects_v1: membership.updatedSubjects,
    ota_teachers_v3: sanitizedTeachers,
  };
  if (assignmentSync.changedCount > 0) {
    changedKeysPayload.ota_jamb_assignments_v1 = assignmentSync.updatedAssignments;
  }
  broadcastToClients('update', {
    version: store.version,
    changedKeys: changedKeysPayload,
  });

  const visibleAssignments = decoded.role === 'ADMIN'
    ? assignmentSync.updatedAssignments
    : filterJambAssignmentsForTeacher({
        teacher: nextTeacher,
        config: jambConfig,
        assignments: assignmentSync.updatedAssignments,
        regularGrid: store.keys['ota_timetable_v2'],
      });

  return res.json({
    success: true,
    jambSubjectIds: membership.selectedIds,
    jambSubjects: membership.updatedSubjects,
    jambAssignments: visibleAssignments,
    skippedConflicts: assignmentSync.skippedConflicts,
  });
});


// --- API ROUTES ---

// --- SERVER-SIDE GEMINI AI ENDPOINTS ---
function handleGeminiRouteError(res: express.Response, err: any, fallbackMsg: string) {
  if (err instanceof GeminiConfigurationError) {
    return res.status(err.statusCode).json({ success: false, error: err.message });
  }
  return res.status(502).json({ success: false, error: err?.message || fallbackMsg });
}

app.post('/api/ai/audit-schedule', requireAuth, async (req, res) => {
  try {
    const { grid = {}, teachers = [], classes = [], subjects = [], conflicts = [] } = req.body || {};
    const result = await runServerTimetableAudit({ grid, teachers, classes, subjects, conflicts });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to run AI schedule audit');
  }
});

app.post('/api/ai/optimize-comfort', requireAuth, async (req, res) => {
  try {
    const { grid = {}, teachers = [], classes = [], subjects = [] } = req.body || {};
    const result = await runServerComfortOptimization({ grid, teachers, classes, subjects });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to run AI comfort optimization');
  }
});

app.post('/api/ai/analyze-errors', requireAuth, async (req, res) => {
  try {
    const { logs = [] } = req.body || {};
    const analysis = await runServerErrorAnalysis({ logs });
    return res.json({ success: true, analysis });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to analyze generation errors');
  }
});

app.post('/api/ai/learn-reference', requireAuth, async (req, res) => {
  try {
    const { input } = req.body || {};
    const result = await runServerLearnReference({ input });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to analyze timetable reference');
  }
});

app.post('/api/ai/moderate-chat', requireAuth, async (req, res) => {
  try {
    const { content = '' } = req.body || {};
    const result = await runServerChatModeration({ content });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to moderate chat content');
  }
});

app.post('/api/ai/suggest-conflict-fix', requireAuth, async (req, res) => {
  try {
    const { conflict, teachers = [], rooms = [] } = req.body || {};
    if (!conflict) {
      return res.status(400).json({ success: false, error: 'Conflict payload is required.' });
    }
    const suggestion = await runServerConflictFix({ conflict, teachers, rooms });
    return res.json({ success: true, suggestion });
  } catch (err: any) {
    return handleGeminiRouteError(res, err, 'Failed to suggest conflict resolution');
  }
});

// --- AI TIMETABLE LIGHTNING-FAST ANALYSIS ENDPOINT ---
app.post('/api/ai/analyze-timetable', requireAuth, async (req, res) => {
  const { level = 'JUNIOR', subjects = [], classes = [], teachers = [], totalSlots = 40 } = req.body || {};
  const result = await runServerLightningAnalysis({ level, subjects, classes, teachers, totalSlots });
  return res.json({
    success: true,
    level,
    ...result,
  });
});

// Authenticated Personal Calendar Feed Link Generator
app.get('/api/calendar/my-link', requireAuth, async (req, res) => {
  const caller = (req as any).user;
  const targetTeacherId = caller.role === 'ADMIN' && typeof req.query.teacherId === 'string' && req.query.teacherId
    ? req.query.teacherId
    : caller.id;
  if (!targetTeacherId) {
    return res.status(400).json({ success: false, error: 'Teacher ID required' });
  }

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) => t && t.id === targetTeacherId);
  if (!teacher) {
    return res.status(404).json({ success: false, error: 'Teacher not found' });
  }

  let token = teacher.calendarToken || serverVault[teacher.id]?.calendarToken;
  if (!token) {
    token = 'cal_' + crypto.randomBytes(8).toString('hex') + Date.now().toString(36);
    teacher.calendarToken = token;
    upsertServerVaultEntry(teacher, 'TEACHER');
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {});
  }

  return res.json({
    success: true,
    teacherId: targetTeacherId,
    token,
    path: `/api/calendar/${encodeURIComponent(targetTeacherId)}/${encodeURIComponent(token)}.ics`
  });
});

// Calendar iCal feed for Teacher Subscription
app.get('/api/calendar/:teacherId/:secretToken.ics', (req, res) => {
  const { teacherId, secretToken } = req.params;

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) => t && t.id === teacherId);

  const effectiveCalendarToken = teacher?.calendarToken || (teacher ? serverVault[teacher.id]?.calendarToken : undefined);
  if (!teacher || !effectiveCalendarToken || !secretToken || !timingSafeEqualStrings(secretToken, effectiveCalendarToken)) {
    return res.status(404).send('Calendar feed not found or invalid token');
  }

  const timetableObj = store.keys['ota_timetable_v2'] || {};
  const subjectsObj = store.keys['ota_subjects_v2'] || {};
  const subjectsList: any[] = Array.isArray(subjectsObj) ? subjectsObj : Object.values(subjectsObj);
  const classesObj = store.keys['ota_classes'] || {};
  const classesList: any[] = Array.isArray(classesObj) ? classesObj : Object.values(classesObj);
  const roomsObj = store.keys['ota_rooms'] || {};
  const roomsList: any[] = Array.isArray(roomsObj) ? roomsObj : Object.values(roomsObj);

  const now = new Date();
  const dayOfWeek = now.getDay();
  const distanceToMon = (1 + 7 - dayOfWeek) % 7;
  const baseMonday = new Date(now);
  baseMonday.setDate(now.getDate() + distanceToMon);

  const formatICSDate = (date: Date, hours: number, minutes: number) => {
    const d = new Date(date);
    d.setHours(hours, minutes, 0, 0);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const ss = '00';
    return `${yyyy}${mm}${dd}T${hh}${min}${ss}Z`;
  };

  const rawSettings = (store.keys['ota_settings_v3'] && typeof store.keys['ota_settings_v3'] === 'object')
    ? store.keys['ota_settings_v3']
    : {};
  const startMatch = typeof rawSettings.schoolStartTime === 'string'
    ? /^(\d{1,2}):(\d{2})$/.exec(rawSettings.schoolStartTime.trim())
    : null;
  let cursorMins = startMatch
    ? (Math.min(23, Math.max(0, parseInt(startMatch[1], 10))) * 60 + Math.min(59, Math.max(0, parseInt(startMatch[2], 10))))
    : (8 * 60 + 5);
  const clampMins = (val: any, fallback: number, min: number, max: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  };
  const periodDurationMins = clampMins(rawSettings.periodDuration, 40, 20, 90);
  const shortBreakMins = clampMins(rawSettings.breakDurationShort, 15, 5, 45);
  const longBreakMins = clampMins(rawSettings.breakDurationLong, 30, 10, 90);

  const periodTimes: { start: [number, number]; end: [number, number] }[] = [];
  for (let i = 0; i < 8; i++) {
    if (i === 4) cursorMins += shortBreakMins;
    else if (i === 7) cursorMins += longBreakMins;
    const pStart = cursorMins;
    const pEnd = cursorMins + periodDurationMins;
    periodTimes.push({
      start: [Math.floor((pStart % 1440) / 60), pStart % 60],
      end: [Math.floor((pEnd % 1440) / 60), pEnd % 60],
    });
    cursorMins = pEnd;
  }

  let icsEvents = '';

  for (const [classId, days] of Object.entries(timetableObj)) {
    if (!days || typeof days !== 'object') continue;
    const cls = classesList.find((c: any) => c.id === classId) || { name: classId };

    for (let dayIdx = 0; dayIdx < 5; dayIdx++) {
      const periods = (days as any)[dayIdx];
      if (!periods || typeof periods !== 'object') continue;

      const eventDate = new Date(baseMonday);
      eventDate.setDate(baseMonday.getDate() + dayIdx);

      for (let pIdx = 0; pIdx < 8; pIdx++) {
        const cell = periods[pIdx];
        if (!cell) continue;

        const isMyCell = cell.teacherId === teacherId || (cell.teacherIds && cell.teacherIds.includes(teacherId));
        if (!isMyCell || cell.subjectId === 'FREE') continue;

        const subj = subjectsList.find((s: any) => s.id === cell.subjectId) || { name: cell.subjectId };
        const room = roomsList.find((r: any) => r.id === cell.roomId) || { name: cell.roomId || 'Assigned Classroom' };
        const pTime = periodTimes[pIdx] || { start: [8 + pIdx, 0], end: [8 + pIdx, 40] };

        const startHour = (pTime.start && pTime.start[0] !== undefined) ? pTime.start[0] : (8 + pIdx);
        const startMin = (pTime.start && pTime.start[1] !== undefined) ? pTime.start[1] : 0;
        const endHour = (pTime.end && pTime.end[0] !== undefined) ? pTime.end[0] : (8 + pIdx);
        const endMin = (pTime.end && pTime.end[1] !== undefined) ? pTime.end[1] : 40;

        const dtStart = formatICSDate(eventDate, startHour, startMin);
        const dtEnd = formatICSDate(eventDate, endHour, endMin);
        const uid = `ota_${teacherId}_${classId}_d${dayIdx}_p${pIdx}@otasmart.edu.ng`;

        icsEvents += `BEGIN:VEVENT
UID:${uid}
DTSTAMP:${formatICSDate(new Date(), 0, 0)}
DTSTART:${dtStart}
DTEND:${dtEnd}
RRULE:FREQ=WEEKLY;BYDAY=${['MO','TU','WE','TH','FR'][dayIdx]}
SUMMARY:${subj.name} (${cls.name})
LOCATION:${room.name}
DESCRIPTION:Class: ${cls.name}\\nSubject: ${subj.name}${cell.lessonNote ? '\\nLesson Note: ' + cell.lessonNote : ''}
END:VEVENT
`;
      }
    }
  }

  const icsBody = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//OTA Smart Timetable//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
X-WR-CALNAME:${teacher.name} Timetable
${icsEvents}END:VCALENDAR`;

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `inline; filename="${teacher.name.replace(/\s+/g, '_')}_schedule.ics"`);
  res.send(icsBody);
});

function mergeListItemSafely(existing: any, incoming: any, id: string): any {
  if (!existing || typeof existing !== 'object' || !incoming || typeof incoming !== 'object') {
    return incoming;
  }
  const merged: any = { ...existing, ...incoming, id: incoming.id || existing.id || id };
  if (Array.isArray(merged.eligibleClassIds) && merged.eligibleClassIds.length === 0) {
    delete merged.eligibleClassIds;
  }
  if (Array.isArray(merged.eligibleSubjectIds) && merged.eligibleSubjectIds.length === 0) {
    delete merged.eligibleSubjectIds;
  }
  return merged;
}

function applyItemUpdate(k: string, id: string, itemData: any, isDelete: boolean) {
  if (LIST_KEYS.includes(k)) {
    let currentArray: any[] = [];
    if (Array.isArray(store.keys[k])) {
      currentArray = [...store.keys[k]];
    } else if (store.keys[k] && typeof store.keys[k] === 'object') {
      currentArray = Object.values(store.keys[k]);
    }

    if (isDelete) {
      store.keys[k] = currentArray.filter((item: any) => item && item.id !== id);
    } else {
      const idx = currentArray.findIndex((item: any) => item && item.id === id);
      if (idx >= 0) {
        currentArray[idx] = mergeListItemSafely(currentArray[idx], itemData, id);
      } else {
        currentArray.push(mergeListItemSafely(null, itemData, id));
      }
      store.keys[k] = enforceListRetentionAndBudget(k, currentArray);
    }
  } else {
    if (!store.keys[k] || typeof store.keys[k] !== 'object' || Array.isArray(store.keys[k])) {
      store.keys[k] = {};
    }
    if (isDelete) {
      delete store.keys[k][id];
    } else {
      store.keys[k][id] = itemData;
    }
  }
}

// Server-Sent Events Endpoint for Sub-Second Real-Time Sync (Role-Filtered)
app.get('/api/sync/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (typeof (res as any).flushHeaders === 'function') {
    (res as any).flushHeaders();
  }

  const auth = authenticateUser(req);
  const role: 'PUBLIC' | 'TEACHER' | 'ADMIN' = auth.authenticated && auth.user ? auth.user.role : 'PUBLIC';
  const userId = auth.authenticated && auth.user ? auth.user.id : undefined;

  const clientId = Math.random().toString(36).substring(2);
  const client: SSEClient = { id: clientId, res, role, userId };
  sseClients.push(client);

  // Send initial state & version filtered by caller's permissions
  const initialKeys = getSanitizedKeys(role, userId);
  res.write(`event: init\ndata: ${JSON.stringify({ version: store.version, keys: initialKeys })}\n\n`);

  req.on('close', () => {
    sseClients = sseClients.filter(c => c.id !== clientId);
  });
});

// GET full or differential state (Strictly Role-Authorized)
app.get('/api/sync/state', (req, res) => {
  const auth = authenticateUser(req);
  const role = auth.authenticated && auth.user ? auth.user.role : 'PUBLIC';
  const userId = auth.authenticated && auth.user ? auth.user.id : undefined;

  const reqVersion = Number(req.query.v) || 0;
  if (reqVersion && reqVersion >= store.version) {
    return res.json({ version: store.version, unchanged: true });
  }
  res.json({
    version: store.version,
    keys: getSanitizedKeys(role, userId)
  });
});

// Narrowly scoped public published-schedule endpoint
app.get('/api/public/timetable', (req, res) => {
  const pubGrid = store.keys['ota_timetable_v2'] || null;
  const hasGrid = !!(pubGrid && typeof pubGrid === 'object' && Object.keys(pubGrid).some(k => k !== '_revisionId'));
  const meta = store.keys['ota_timetable_metadata_v1'] || (hasGrid
    ? {
        revisionId: pubGrid?._revisionId || 1,
        publishedAt: Date.now(),
        publishedBy: 'System',
        status: 'PUBLISHED'
      }
    : {
        revisionId: 0,
        publishedAt: 0,
        publishedBy: '',
        status: 'DRAFT'
      });
  return res.json({
    success: true,
    timetable: hasGrid ? pubGrid : null,
    metadata: meta,
    schools: store.keys['ota_schools_v1'] || [],
    classes: store.keys['ota_classes'] || [],
    subjects: store.keys['ota_subjects_v2'] || [],
    rooms: store.keys['ota_rooms'] || [],
    jambConfig: sanitizePublicJambConfig(store.keys['ota_jamb_config_v1']),
    jambSubjects: sanitizePublicJambSubjects(store.keys['ota_jamb_subjects_v1']),
    jambAssignments: sanitizePublicJambAssignments(store.keys['ota_jamb_assignments_v1'])
  });
});

// Authoritative Timetable Publication Endpoint (Awaited, Race-Safe, Revision-Controlled)
app.post('/api/timetable/publish', requireAdmin, (req, res) => {
  return enqueueTimetableOperation(async () => {
    const { timetable, baseRevisionId, publisher, force } = req.body;
    if (!timetable || typeof timetable !== 'object' || Object.keys(timetable).length === 0) {
      return res.status(400).json({ success: false, error: 'Valid non-empty timetable structure is required for publication' });
    }

    // Validate schedule structure
    for (const [classId, days] of Object.entries(timetable)) {
      if (classId === '_revisionId') continue;
      if (typeof days !== 'object' || days === null) {
        return res.status(400).json({ success: false, error: `Invalid days structure for class ${classId}` });
      }
    }

    // Enforce strict zero-Interclash (teacher in >1 class at same time) & zero-Extraclash (>1 teacher or >1 subject in 1 class slot)
    const storeClasses = Array.isArray(store.keys['ota_classes'])
      ? store.keys['ota_classes']
      : Object.values(store.keys['ota_classes'] || ALL_CLASSES);
    const storeTeachers = Array.isArray(store.keys['ota_teachers_v3'])
      ? store.keys['ota_teachers_v3']
      : Object.values(store.keys['ota_teachers_v3'] || {});
    const storeSubjects = Array.isArray(store.keys['ota_subjects_v2'])
      ? store.keys['ota_subjects_v2']
      : Object.values(store.keys['ota_subjects_v2'] || ALL_SUBJECTS);

    const clashReport = findTimetableClashes(
      timetable,
      storeClasses as any[],
      storeTeachers as any[],
      storeSubjects as any[]
    );
    if (clashReport.hasClashes) {
      return res.status(400).json({
        success: false,
        code: 'TIMETABLE_CLASH_DETECTED',
        error: clashReport.summaryMessages[0] || 'Timetable contains an Interclash or Extraclash.',
        clashes: clashReport.summaryMessages,
        details: clashReport
      });
    }

    const prevMetaRaw = store.keys['ota_timetable_metadata_v1'];
    let currentRev = 0;
    if (prevMetaRaw && typeof prevMetaRaw.revisionId === 'number' && prevMetaRaw.revisionId > 0) {
      currentRev = prevMetaRaw.revisionId;
    } else if (store.keys['ota_timetable_v2'] && typeof store.keys['ota_timetable_v2']._revisionId === 'number' && store.keys['ota_timetable_v2']._revisionId > 0) {
      currentRev = store.keys['ota_timetable_v2']._revisionId;
    }

    // Monotonic Concurrency check: Reject stale conflicting publication if force: true is not provided
    // Only trigger conflict if a recent concurrent publish happened in the last 60 seconds
    const isBaseline = (baseRevisionId === undefined || baseRevisionId <= 1) && currentRev <= 1;
    const isRecentOtherPublish = prevMetaRaw?.publishedAt && (Date.now() - prevMetaRaw.publishedAt < 60000);
    const isStaleConflict = !force && typeof baseRevisionId === 'number' && !isBaseline && (baseRevisionId < currentRev) && isRecentOtherPublish;

    if (isStaleConflict) {
      return res.status(409).json({
        success: false,
        error: `Conflict: Publication rejected. The timetable has already advanced to revision #${currentRev}. Please refresh and review before publishing.`,
        currentRevisionId: currentRev
      });
    }

    // Monotonic publication: Always advance cleanly to the next authoritative revision
    const nextRevisionId = Math.max(currentRev, typeof baseRevisionId === 'number' ? baseRevisionId : 0) + 1;
    const adminUser = (req as any).user;
    const publishingUser = publisher || adminUser?.username || 'Administrator';

    const newMeta = {
      revisionId: nextRevisionId,
      publishedAt: Date.now(),
      publishedBy: publishingUser,
      status: 'PUBLISHED'
    };

    // Archive previous published timetable into history
    const currentPublished = store.keys['ota_timetable_v2'];
    if (currentPublished && typeof currentPublished === 'object' && Object.keys(currentPublished).length > 0) {
      const historyEntry = {
        id: 'hist_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        timestamp: Date.now(),
        action: `Timetable Published (Rev #${nextRevisionId})`,
        user: publishingUser,
        snapshot: currentPublished
      };
      let historyList: any[] = [];
      if (Array.isArray(store.keys['ota_history_v2'])) {
        historyList = [...store.keys['ota_history_v2']];
      } else if (store.keys['ota_history_v2']) {
        historyList = Object.values(store.keys['ota_history_v2']);
      }
      historyList.push(historyEntry);
      if (historyList.length > 5) {
        historyList = historyList.slice(-5);
      }
      store.keys['ota_history_v2'] = historyList;
    }

    // Embed revision ID into the timetable structure
    const authoritativeTimetable = { ...timetable, _revisionId: nextRevisionId };

    // Update store keys atomically & purge redundant bloated monolithic keys
    store.keys['ota_timetable_v2'] = authoritativeTimetable;
    store.keys['ota_timetable_metadata_v1'] = newMeta;
    delete store.keys['ota_timetable_draft_v1']; // Clear published draft
    delete store.keys['app_state'];

    // Add system notification (capped at 300 entries to stay well under Firestore 1MB doc limit)
    const pubNotification = {
      id: 'notif_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      recipientId: 'ALL',
      title: `Timetable Published (Revision #${nextRevisionId})`,
      message: `${publishingUser} has officially published schedule revision #${nextRevisionId}.`,
      details: 'All faculty and student views have been updated to this authoritative revision.',
      type: 'INFO',
      category: 'TIMETABLE',
      isRead: false,
      timestamp: Date.now()
    };
    let notifs: any[] = [];
    if (Array.isArray(store.keys['ota_notifications_v2'])) {
      notifs = [...store.keys['ota_notifications_v2']];
    } else if (store.keys['ota_notifications_v2']) {
      notifs = Object.values(store.keys['ota_notifications_v2']);
    }
    notifs = [pubNotification, ...notifs].slice(0, 300);
    store.keys['ota_notifications_v2'] = notifs;

    store.version = Date.now();

    // Persist atomically to Firebase Firestore (zero local disk storage)
    try {
      const firestoreWrites: Promise<any>[] = [
        syncOtaStoreDocToFirestore('ota_timetable_v2', authoritativeTimetable),
        syncOtaStoreDocToFirestore('ota_timetable_metadata_v1', newMeta),
        updateOtaStoreListInFirestore('ota_notifications_v2', (remoteNotifs: any[]) =>
          [pubNotification, ...remoteNotifs.filter((n: any) => n && n.id !== pubNotification.id)].slice(0, 300)
        ).then((txNotifs) => {
          if (txNotifs) store.keys['ota_notifications_v2'] = txNotifs;
        }),
        deleteOtaStoreDocFromFirestore('ota_timetable_draft_v1')
      ];
      if (store.keys['ota_history_v2'] !== undefined) {
        firestoreWrites.push(syncOtaStoreDocToFirestore('ota_history_v2', store.keys['ota_history_v2']));
      }
      await Promise.all(firestoreWrites);
    } catch (cloudErr: any) {
      console.error('[Firestore Cloud Sync] Timetable publish persistence error:', cloudErr);
      return res.status(500).json({ success: false, error: 'Database persistence failure: could not save published timetable to Firestore' });
    }

    // Broadcast canonical update to all connected SSE clients immediately
    broadcastToClients('update', {
      version: store.version,
      changedKeys: {
        ota_timetable_v2: authoritativeTimetable,
        ota_timetable_metadata_v1: newMeta,
        ota_notifications_v2: store.keys['ota_notifications_v2'],
        ota_timetable_draft_v1: null,
        ...(store.keys['ota_history_v2'] !== undefined ? { ota_history_v2: store.keys['ota_history_v2'] } : {})
      }
    });

    return res.json({
      success: true,
      revisionId: nextRevisionId,
      metadata: newMeta,
      timetable: authoritativeTimetable,
      version: store.version
    });
  });
});

// GET full store for Developer Backup (Admin or Developer Passphrase/Token only)
app.get('/api/sync/store', (req, res) => {
  if (verifyDeveloperAccess(req)) {
    return res.json({ version: store.version, keys: getSanitizedKeys('ADMIN') });
  }
  const auth = authenticateUser(req);
  if (!auth.authenticated || auth.user?.role !== 'ADMIN') {
    return res.status(403).json({ success: false, error: 'Forbidden: Admin or developer authorization required' });
  }
  return res.json({ version: store.version, keys: getSanitizedKeys('ADMIN') });
});

// Authenticated Lesson Note Update
app.post('/api/timetable/lesson-note', requireAuth, (req, res) => {
  return enqueueTimetableOperation(async () => {
    const { classId, day, period, note, link } = req.body;
    const user = (req as any).user;
    const timetable = store.keys['ota_timetable_v2'];
    if (timetable && timetable[classId]?.[day]?.[period]) {
      const slot = timetable[classId][day][period];
      if (user.role === 'ADMIN' || slot.teacherId === user.id || (slot.teacherIds && slot.teacherIds.includes(user.id))) {
        slot.lessonNote = note;
        slot.lessonLink = link;
        store.version = Date.now();
        await syncOtaStoreDocToFirestore('ota_timetable_v2', timetable);
        broadcastToClients('update', {
          version: store.version,
          changedKeys: { ota_timetable_v2: timetable }
        });
        return res.json({ success: true, slot });
      }
      return res.status(403).json({ success: false, error: 'Unauthorized to modify this lesson slot' });
    }
    return res.status(404).json({ success: false, error: 'Timetable slot not found' });
  });
});

// Per-key mutex map for /api/sync/update so concurrent writes to the same list key never interleave
const syncKeyWriteChains = new Map<string, Promise<any>>();
function enqueueSyncKeyOperation<R>(key: string, fn: () => Promise<R>): Promise<R> {
  const prev = syncKeyWriteChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(() => undefined, () => undefined);
  syncKeyWriteChains.set(key, cleanup);
  cleanup.then(() => {
    if (syncKeyWriteChains.get(key) === cleanup) {
      syncKeyWriteChains.delete(key);
    }
  });
  return next;
}

// POST single update (Strictly Authenticated and Authorized)
app.post('/api/sync/update', requireAuth, async (req, res) => {
  const user = (req as any).user;
  const { key, data, isDelete, updates } = req.body;
  const item_id = req.body?.item_id || req.body?.itemId;

  const TEACHER_ALLOWED_LIST_KEYS = [
    'ota_requests_v2',
    'ota_absences_v1',
    'ota_chat_messages',
    'ota_notifications_v2',
    'ota_audit_logs_v1'
  ];

  const sanitizeForKey = (k: string, payload: any) => {
    if (k === 'ota_teachers_v3' && payload && typeof payload === 'object') {
      return sanitizeTeacherRecord(payload, false);
    }
    if (k === 'ota_admins' && payload && typeof payload === 'object') {
      return sanitizeAdminRecord(payload);
    }
    return payload;
  };

  // Strict permission checks based on role
  if (user.role !== 'ADMIN') {
    if (key === 'ota_teachers_v3') {
      if (item_id !== user.id) {
        return res.status(403).json({ success: false, error: 'Forbidden: You can only update your own teacher profile' });
      }
      if (data && typeof data === 'object') {
        delete data.isApproved;
        delete data.approvalStatus;
        delete data.password;
        delete data.recoveryCode;
        delete data.calendarToken;
      }
    } else if (key && TEACHER_ALLOWED_LIST_KEYS.includes(key)) {
      // Allowed teacher mutation keys
    } else if (updates && typeof updates === 'object') {
      for (const [p, v] of Object.entries(updates)) {
        const dotIdx = p.indexOf('.');
        const root = dotIdx >= 0 ? p.slice(0, dotIdx) : p;
        const isOwnTeacherPath = p === `ota_teachers_v3.${user.id}`;
        if (!isOwnTeacherPath && !TEACHER_ALLOWED_LIST_KEYS.includes(root)) {
          return res.status(403).json({ success: false, error: 'Forbidden: Unauthorized update key for teacher role' });
        }
        if (isOwnTeacherPath && v && typeof v === 'object') {
          delete (v as any).isApproved;
          delete (v as any).approvalStatus;
          delete (v as any).password;
          delete (v as any).recoveryCode;
          delete (v as any).calendarToken;
        }
      }
    } else {
      return res.status(403).json({ success: false, error: 'Forbidden: Teachers cannot modify system configuration or timetables' });
    }
  }

  // Published timetable mutations MUST use /api/timetable/publish
  if (key === 'ota_timetable_v2' || (updates && Object.keys(updates).some(k => k === 'ota_timetable_v2' || k.startsWith('ota_timetable_v2.')))) {
    return res.status(400).json({
      success: false,
      error: 'Direct writes to ota_timetable_v2 are disallowed. All timetable publications must use POST /api/timetable/publish'
    });
  }

  // Internal release, schema, migration, backup, and server vault keys cannot be overwritten directly via /api/sync/update
  if (
    (key && isInternalPreservationOrBackupKey(key)) ||
    (updates && Object.keys(updates).some(k => {
      const dotIdx = k.indexOf('.');
      return isInternalPreservationOrBackupKey(dotIdx >= 0 ? k.slice(0, dotIdx) : k);
    }))
  ) {
    return res.status(403).json({
      success: false,
      error: 'Forbidden: Internal preservation, schema, release, and backup keys can only be modified through dedicated lifecycle endpoints.'
    });
  }

  // Prevent accidental single-item object overwrite from turning list keys into primitive value arrays
  if (key && LIST_KEYS.includes(key) && (!item_id || item_id === 'fixed') && !isDelete && data !== null && data !== undefined && !Array.isArray(data)) {
    const vals = typeof data === 'object' ? Object.values(data) : [];
    const looksLikeObjectMap = vals.length === 0 || vals.every(v => v && typeof v === 'object');
    if (!looksLikeObjectMap) {
      return res.status(400).json({
        success: false,
        error: `Invalid list payload for ${key}: whole-list replacement requires an array (or provide item_id for single-item upsert).`
      });
    }
  }

  // Server-side validation & normalization for JAMB configuration, subjects, and assignments
  let normalizedBodyData = data;
  let jambSubjectTeacherDelta: { subjectId: string; addedTeacherIds: string[]; removedTeacherIds: string[] } | null = null;
  const knownTeacherIdSet =
    storeHydrationState === 'hydrated' && Array.isArray(store.keys['ota_teachers_v3'])
      ? new Set(
          store.keys['ota_teachers_v3']
            .filter((t: any) => t && typeof t.id === 'string' && t.id.trim())
            .map((t: any) => t.id.trim())
        )
      : null;

  if (key === 'ota_jamb_config_v1' && !isDelete && data && typeof data === 'object') {
    normalizedBodyData = normalizeJambConfig({ ...data, updatedBy: user.name || user.username || 'Admin' });
  } else if (key === 'ota_jamb_subjects_v1' && item_id && item_id !== 'fixed' && !isDelete && data && typeof data === 'object') {
    const rawNormSub = normalizeJambSubject({ ...data, id: item_id });
    if (!rawNormSub) {
      return res.status(400).json({ success: false, error: 'Invalid JAMB subject payload: name is required.' });
    }
    const normSub = knownTeacherIdSet
      ? { ...rawNormSub, assignedTeacherIds: rawNormSub.assignedTeacherIds.filter((tid) => knownTeacherIdSet.has(tid)) }
      : rawNormSub;
    const rawExistingSubs = store.keys['ota_jamb_subjects_v1'] || [];
    const existingSubList = Array.isArray(rawExistingSubs) ? rawExistingSubs : Object.values(rawExistingSubs);
    const prevSub = existingSubList.find((s: any) => s && s.id === item_id);
    if (prevSub) {
      const prevTids: string[] = Array.isArray(prevSub.assignedTeacherIds) ? prevSub.assignedTeacherIds : [];
      const nextTids: string[] = Array.isArray(normSub.assignedTeacherIds) ? normSub.assignedTeacherIds : [];
      const addedTeacherIds = nextTids.filter((tid) => !prevTids.includes(tid));
      const removedTeacherIds = prevTids.filter((tid) => !nextTids.includes(tid));
      if (addedTeacherIds.length > 0 || removedTeacherIds.length > 0) {
        jambSubjectTeacherDelta = { subjectId: item_id, addedTeacherIds, removedTeacherIds };
      }
    }
    normalizedBodyData = normSub;
  } else if (key === 'ota_jamb_assignments_v1' && item_id && item_id !== 'fixed' && !isDelete && data && typeof data === 'object') {
    const rawNormAssignment = normalizeJambAssignment({ ...data, id: item_id, createdBy: data.createdBy || user.name || user.username || 'Admin' });
    if (!rawNormAssignment) {
      return res.status(400).json({ success: false, error: 'Invalid JAMB lesson payload.' });
    }
    const normAssignment = knownTeacherIdSet
      ? { ...rawNormAssignment, teacherIds: rawNormAssignment.teacherIds.filter((tid) => knownTeacherIdSet.has(tid)) }
      : rawNormAssignment;
    const config = normalizeJambConfig(store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG);
    const jambSubjects = (Array.isArray(store.keys['ota_jamb_subjects_v1']) ? store.keys['ota_jamb_subjects_v1'] : Object.values(store.keys['ota_jamb_subjects_v1'] || {}))
      .map((s: any) => normalizeJambSubject(s))
      .filter((s: any) => Boolean(s));
    const existingAssignments = (Array.isArray(store.keys['ota_jamb_assignments_v1']) ? store.keys['ota_jamb_assignments_v1'] : Object.values(store.keys['ota_jamb_assignments_v1'] || {}))
      .map((a: any) => normalizeJambAssignment(a))
      .filter((a: any) => Boolean(a));
    const classes = Array.isArray(store.keys['ota_classes']) ? store.keys['ota_classes'] : Object.values(store.keys['ota_classes'] || {});
    const teachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
    const validation = validateJambAssignment({
      candidate: normAssignment,
      config,
      jambSubjects,
      existingAssignments,
      regularGrid: store.keys['ota_timetable_v2'],
      classes,
      teachers
    });
    if (!validation.valid) {
      return res.status(409).json({
        success: false,
        error: validation.errors[0]?.message || 'JAMB scheduling conflict detected.',
        errors: validation.errors
      });
    }
    normalizedBodyData = normAssignment;
  }

  const now = Date.now();
  store.version = now;
  const scrubbedKeys = new Set<string>();
  const touchedRoots = new Set<string>();

  const syncCredentialsIfIncluded = async (targetKey: string, itemId: string, itemObj: any, isRemoval: boolean = false) => {
    if (targetKey !== 'ota_teachers_v3' && targetKey !== 'ota_admins') return;
    if (isRemoval || itemObj === null || itemObj === undefined) {
      delete serverVault[itemId];
      await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {});
      return;
    }
    if (typeof itemObj !== 'object') return;

    const list = Array.isArray(store.keys[targetKey]) ? store.keys[targetKey] : Object.values(store.keys[targetKey] || {});
    const memItem = list.find((x: any) => x && x.id === itemId);

    let secretsChanged = false;
    if (typeof itemObj.password === 'string' && itemObj.password.length > 0) {
      const hashed = /^\$2[aby]\$/.test(itemObj.password)
        ? itemObj.password
        : bcrypt.hashSync(itemObj.password, 10);
      itemObj.password = hashed;
      if (memItem) memItem.password = hashed;
      secretsChanged = true;
    }
    if (typeof itemObj.recoveryCode === 'string' && itemObj.recoveryCode.length > 0) {
      if (memItem) memItem.recoveryCode = itemObj.recoveryCode;
      secretsChanged = true;
    }
    if (typeof itemObj.calendarToken === 'string' && itemObj.calendarToken.length > 0) {
      if (memItem) memItem.calendarToken = itemObj.calendarToken;
      secretsChanged = true;
    }

    if (secretsChanged || serverVault[itemId]) {
      upsertServerVaultEntry(memItem || { ...itemObj, id: itemId }, targetKey === 'ota_admins' ? 'ADMIN' : 'TEACHER');
      await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {});
    }
  };

  const syncAdminsAndVaultToFirestore = async (adminList?: any[]) => {
    const list = adminList || (Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'] || {}));
    list.forEach((a: any) => upsertServerVaultEntry(a, 'ADMIN'));
    const sanitizedAdmins = list.map(sanitizeAdminRecord);
    await Promise.all([
      syncOtaStoreDocToFirestore('ota_admins', sanitizedAdmins),
      syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault))
    ]);
  };

  if (updates && typeof updates === 'object') {
    for (const [pathKey, val] of Object.entries(updates)) {
      const dotIdx = pathKey.indexOf('.');
      if (dotIdx >= 0) {
        const k = pathKey.slice(0, dotIdx);
        const id = pathKey.slice(dotIdx + 1);
        const isRemoval = val === null || val === undefined;
        await enqueueSyncKeyOperation(k, async () => {
          applyItemUpdate(k, id, val, isRemoval);
          touchedRoots.add(k);
          await syncCredentialsIfIncluded(k, id, val, isRemoval);
          if (k === 'ota_teachers_v3' && isRemoval) {
            const scrubRes = scrubTeacherFromTimetable(id);
            for (const sKey of scrubRes.changedKeys) scrubbedKeys.add(sKey);
          }
          if (LIST_KEYS.includes(k)) {
            const itemPayload = sanitizeForKey(k, val);
            const memSeedRaw = Array.isArray(store.keys[k]) ? store.keys[k] : Object.values(store.keys[k] || {});
            const memSeed = (k === 'ota_teachers_v3' || k === 'ota_admins')
              ? memSeedRaw.map((item: any) => sanitizeForKey(k, item))
              : memSeedRaw;
            const txUpdated = await updateOtaStoreListInFirestore(
              k,
              (list: any[]) => {
                if (itemPayload === null || itemPayload === undefined) {
                  return list.filter((i: any) => i && i.id !== id);
                }
                const idx = list.findIndex((i: any) => i && i.id === id);
                if (idx >= 0) list[idx] = mergeListItemSafely(list[idx], itemPayload, id);
                else list.push(mergeListItemSafely(null, itemPayload, id));
                return list;
              },
              { fallbackIfMissing: memSeed, allowEmpty: isRemoval }
            );
            if (txUpdated && !isFirestoreKeyWriteActive(k)) {
              if (k === 'ota_teachers_v3') {
                const curList = Array.isArray(store.keys[k]) ? store.keys[k] : Object.values(store.keys[k] || {});
                store.keys[k] = txUpdated.map((rt: any) => rehydrateTeacherRecord(rt, curList));
              } else if (k === 'ota_admins') {
                const curList = Array.isArray(store.keys[k]) ? store.keys[k] : Object.values(store.keys[k] || {});
                store.keys[k] = txUpdated.map((ra: any) => rehydrateAdminRecord(ra, curList));
              } else {
                store.keys[k] = txUpdated;
              }
            } else if (!txUpdated && !isFirestoreKeyWriteActive(k) && storeHydrationState === 'hydrated') {
              const fallbackPayload = (k === 'ota_teachers_v3' || k === 'ota_admins')
                ? (Array.isArray(store.keys[k]) ? store.keys[k] : []).map((x: any) => sanitizeForKey(k, x))
                : store.keys[k];
              syncOtaStoreDocToFirestore(k, fallbackPayload).catch(() => {});
            }
          }
        });
      } else {
        touchedRoots.add(pathKey);
        await enqueueSyncKeyOperation(pathKey, async () => {
          if (val === null || val === undefined) {
            delete store.keys[pathKey];
            await deleteOtaStoreDocFromFirestore(pathKey);
          } else {
            if (LIST_KEYS.includes(pathKey)) {
              const cleanArr = Array.isArray(val)
                ? val.filter((i: any) => i !== null && i !== undefined)
                : (val && typeof val === 'object' ? Object.values(val).filter((i: any) => i !== null && i !== undefined) : []);
              store.keys[pathKey] = enforceListRetentionAndBudget(pathKey, cleanArr);
            } else {
              store.keys[pathKey] = val;
            }
            if (pathKey === 'ota_teachers_v3') {
              await syncTeachersAndVaultToFirestore(store.keys[pathKey]);
            } else if (pathKey === 'ota_admins') {
              await syncAdminsAndVaultToFirestore(store.keys[pathKey]);
            } else {
              await syncOtaStoreDocToFirestore(pathKey, store.keys[pathKey]);
            }
          }
        });
      }
    }
  } else if (key) {
    touchedRoots.add(key);
    await enqueueSyncKeyOperation(key, async () => {
      if (item_id && item_id !== 'fixed') {
        applyItemUpdate(key, item_id, normalizedBodyData, !!isDelete);
        await syncCredentialsIfIncluded(key, item_id, normalizedBodyData, !!isDelete);
        if (key === 'ota_teachers_v3' && isDelete) {
          const scrubRes = scrubTeacherFromTimetable(item_id);
          for (const sKey of scrubRes.changedKeys) scrubbedKeys.add(sKey);
        }
        if (LIST_KEYS.includes(key)) {
          const itemPayload = sanitizeForKey(key, normalizedBodyData);
          const memSeedRaw = Array.isArray(store.keys[key]) ? store.keys[key] : Object.values(store.keys[key] || {});
          const memSeed = (key === 'ota_teachers_v3' || key === 'ota_admins')
            ? memSeedRaw.map((item: any) => sanitizeForKey(key, item))
            : memSeedRaw;
          const txUpdated = await updateOtaStoreListInFirestore(
            key,
            (list: any[]) => {
              if (isDelete) return list.filter((i: any) => i && i.id !== item_id);
              const idx = list.findIndex((i: any) => i && i.id === item_id);
              if (idx >= 0) list[idx] = mergeListItemSafely(list[idx], itemPayload, item_id);
              else list.push(mergeListItemSafely(null, itemPayload, item_id));
              return list;
            },
            { fallbackIfMissing: memSeed, allowEmpty: !!isDelete }
          );
          if (txUpdated && !isFirestoreKeyWriteActive(key)) {
            if (key === 'ota_teachers_v3') {
              const curList = Array.isArray(store.keys[key]) ? store.keys[key] : Object.values(store.keys[key] || {});
              store.keys[key] = txUpdated.map((rt: any) => rehydrateTeacherRecord(rt, curList));
            } else if (key === 'ota_admins') {
              const curList = Array.isArray(store.keys[key]) ? store.keys[key] : Object.values(store.keys[key] || {});
              store.keys[key] = txUpdated.map((ra: any) => rehydrateAdminRecord(ra, curList));
            } else {
              store.keys[key] = txUpdated;
            }
          } else if (!txUpdated && !isFirestoreKeyWriteActive(key) && storeHydrationState === 'hydrated') {
            const fallbackPayload = (key === 'ota_teachers_v3' || key === 'ota_admins')
              ? (Array.isArray(store.keys[key]) ? store.keys[key] : []).map((x: any) => sanitizeForKey(key, x))
              : store.keys[key];
            syncOtaStoreDocToFirestore(key, fallbackPayload).catch(() => {});
          }
        } else {
          await syncOtaStoreDocToFirestore(key, store.keys[key]);
        }
      } else {
        if (isDelete || normalizedBodyData === null || normalizedBodyData === undefined) {
          delete store.keys[key];
          await deleteOtaStoreDocFromFirestore(key);
        } else {
          if (LIST_KEYS.includes(key)) {
            let rawArr: any[] = [];
            if (Array.isArray(normalizedBodyData)) {
              rawArr = normalizedBodyData.filter((i: any) => i !== null && i !== undefined);
            } else if (normalizedBodyData && typeof normalizedBodyData === 'object') {
              rawArr = Object.values(normalizedBodyData).filter((i: any) => i !== null && i !== undefined);
            }
            store.keys[key] = enforceListRetentionAndBudget(key, rawArr);
          } else {
            store.keys[key] = normalizedBodyData;
          }
          if (key === 'ota_teachers_v3') {
            await syncTeachersAndVaultToFirestore(store.keys[key]);
          } else if (key === 'ota_admins') {
            await syncAdminsAndVaultToFirestore(store.keys[key]);
          } else {
            await syncOtaStoreDocToFirestore(key, store.keys[key]);
          }
        }
      }
    });
  }

  const changedKeys: Record<string, any> = {};
  touchedRoots.forEach(root => {
    if (store.keys[root] === undefined) {
      changedKeys[root] = null;
    } else if (root === 'ota_teachers_v3') {
      const list = Array.isArray(store.keys[root]) ? store.keys[root] : Object.values(store.keys[root] || {});
      changedKeys[root] = list.map((t: any) => sanitizeTeacherRecord(t, false));
    } else if (root === 'ota_admins') {
      const list = Array.isArray(store.keys[root]) ? store.keys[root] : Object.values(store.keys[root] || {});
      changedKeys[root] = list.map(sanitizeAdminRecord);
    } else {
      changedKeys[root] = store.keys[root];
    }
  });

  if (jambSubjectTeacherDelta) {
    const rawSubs = store.keys['ota_jamb_subjects_v1'] || [];
    const normSubs = (Array.isArray(rawSubs) ? rawSubs : Object.values(rawSubs))
      .map((s: any) => normalizeJambSubject(s))
      .filter((s: any) => Boolean(s));
    const rawAsgs = store.keys['ota_jamb_assignments_v1'] || [];
    const normAsgs = (Array.isArray(rawAsgs) ? rawAsgs : Object.values(rawAsgs))
      .map((a: any) => normalizeJambAssignment(a))
      .filter((a: any) => Boolean(a));
    const jConfig = normalizeJambConfig(store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG);
    const jClasses = Array.isArray(store.keys['ota_classes']) ? store.keys['ota_classes'] : Object.values(store.keys['ota_classes'] || {});
    const jTeachersRaw = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});

    const deltaSync = syncJambSubjectTeacherDeltaToAssignments({
      jambSubjectId: jambSubjectTeacherDelta.subjectId,
      addedTeacherIds: jambSubjectTeacherDelta.addedTeacherIds,
      removedTeacherIds: jambSubjectTeacherDelta.removedTeacherIds,
      assignments: normAsgs,
      jambSubjects: normSubs,
      config: jConfig,
      regularGrid: store.keys['ota_timetable_v2'],
      classes: jClasses,
      teachers: jTeachersRaw,
      now,
    });
    if (deltaSync.changedCount > 0) {
      store.keys['ota_jamb_assignments_v1'] = deltaSync.updatedAssignments;
      changedKeys['ota_jamb_assignments_v1'] = deltaSync.updatedAssignments;
      await syncOtaStoreDocToFirestore('ota_jamb_assignments_v1', deltaSync.updatedAssignments).catch(() => {});
    }

    // Also keep teacher.jambSubjectIds consistent when admin adds or removes teachers on a JAMB subject
    const addSet = new Set(jambSubjectTeacherDelta.addedTeacherIds);
    const remSet = new Set(jambSubjectTeacherDelta.removedTeacherIds);
    let teachersDirty = false;
    const syncedTeachers = jTeachersRaw.map((t: any) => {
      if (!t || !t.id) return t;
      const cur: string[] = Array.isArray(t.jambSubjectIds) ? [...t.jambSubjectIds] : [];
      const hasSub = cur.includes(jambSubjectTeacherDelta!.subjectId);
      if (addSet.has(t.id) && !hasSub) {
        teachersDirty = true;
        return { ...t, jambSubjectIds: [...cur, jambSubjectTeacherDelta!.subjectId], updatedAt: now };
      }
      if (remSet.has(t.id) && hasSub) {
        teachersDirty = true;
        return { ...t, jambSubjectIds: cur.filter((id) => id !== jambSubjectTeacherDelta!.subjectId), updatedAt: now };
      }
      return t;
    });
    if (teachersDirty) {
      store.keys['ota_teachers_v3'] = syncedTeachers;
      changedKeys['ota_teachers_v3'] = syncedTeachers.map((t: any) => sanitizeTeacherRecord(t, false));
      await syncTeachersAndVaultToFirestore(syncedTeachers).catch(() => {});
    }
  }

  if (touchedRoots.has('ota_jamb_config_v1') && store.keys['ota_jamb_assignments_v1'] !== undefined) {
    changedKeys['ota_jamb_assignments_v1'] = store.keys['ota_jamb_assignments_v1'];
  }

  for (const sKey of scrubbedKeys) {
    if (store.keys[sKey] !== undefined) {
      changedKeys[sKey] = store.keys[sKey];
      await syncOtaStoreDocToFirestore(sKey, store.keys[sKey]);
    }
  }

  // If teacher record(s) updated/completed via /api/sync/update, auto-bind unassigned timetable slots
  if (touchedRoots.has('ota_teachers_v3')) {
    const updatedTeacherIds = new Set<string>();
    if (key === 'ota_teachers_v3' && item_id && !isDelete) {
      updatedTeacherIds.add(item_id);
    } else if (updates && typeof updates === 'object') {
      for (const pathKey of Object.keys(updates)) {
        if (pathKey.startsWith('ota_teachers_v3.') && updates[pathKey]) {
          const dotIdx = pathKey.indexOf('.');
          updatedTeacherIds.add(pathKey.slice(dotIdx + 1));
        }
      }
    }
    const allTeachers = Array.isArray(store.keys['ota_teachers_v3'])
      ? store.keys['ota_teachers_v3']
      : Object.values(store.keys['ota_teachers_v3'] || {});
    for (const tid of updatedTeacherIds) {
      const tObj = allTeachers.find((t: any) => t && t.id === tid);
      if (tObj) {
        const bindRes = await autoBindTeacherToActiveTimetables(tObj, {
          unbindRemovedSlots: tObj.isCompleted === true && Array.isArray(tObj.assignedClasses),
          requireNonEmptyClasses: true,
          allTeachers
        });
        Object.assign(changedKeys, bindRes.changedKeys);
      }
    }
  }

  broadcastToClients('update', {
    version: store.version,
    changedKeys
  });

  return res.json({ success: true, version: store.version });
});

// Helper to resolve an account (Teacher or Admin) by email or username for password recovery
async function findAccountForPasswordReset(identifier: string, preferredRole?: string): Promise<{
  account: any;
  role: 'TEACHER' | 'ADMIN';
} | null> {
  const cleanId = String(identifier || '').trim().toLowerCase();
  if (!cleanId) return null;

  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanId);
  const reqRole = typeof preferredRole === 'string' ? preferredRole.trim().toUpperCase() : '';

  const getTeachers = () => {
    const raw = store.keys['ota_teachers_v3'] || [];
    return Array.isArray(raw) ? raw : Object.values(raw);
  };
  const getAdmins = () => {
    const raw = store.keys['ota_admins'] || [];
    return Array.isArray(raw) ? raw : Object.values(raw);
  };

  const matchTeacher = (list: any[]) =>
    list.find((t: any) => {
      if (!t || isSyntheticTestTeacher(t)) return false;
      const uName = (t.username || '').trim().toLowerCase();
      const email = (t.contactEmail || t.email || '').trim().toLowerCase();
      return isEmail ? email === cleanId : (uName === cleanId || email === cleanId);
    });

  const matchAdmin = (list: any[]) =>
    list.find((a: any) => {
      if (!a) return false;
      const uName = (a.username || '').trim().toLowerCase();
      const email = (a.adminEmail || a.contactEmail || a.email || '').trim().toLowerCase();
      return isEmail ? email === cleanId : (uName === cleanId || email === cleanId);
    });

  let tMatch = matchTeacher(getTeachers());
  let aMatch = matchAdmin(getAdmins());

  if (!tMatch && !aMatch && shouldAllowDirectFirestoreFallbackRead()) {
    try {
      const [remoteTeachers, remoteAdmins] = await Promise.all([
        getOtaStoreDocFromFirestore('ota_teachers_v3'),
        getOtaStoreDocFromFirestore('ota_admins')
      ]);
      if (Array.isArray(remoteTeachers)) {
        const mem = getTeachers();
        const hydrated = remoteTeachers
          .filter((rt: any) => rt && rt.id && !isSyntheticTestTeacher(rt))
          .map((rt: any) => rehydrateTeacherRecord(rt, mem));
        if (hydrated.length > 0) {
          store.keys['ota_teachers_v3'] = hydrated;
          tMatch = matchTeacher(hydrated);
        }
      }
      if (Array.isArray(remoteAdmins)) {
        const mem = getAdmins();
        const hydratedAdmins = remoteAdmins
          .filter((ra: any) => ra && ra.id)
          .map((ra: any) => rehydrateAdminRecord(ra, mem));
        if (hydratedAdmins.length > 0) {
          store.keys['ota_admins'] = hydratedAdmins;
          aMatch = matchAdmin(hydratedAdmins);
        }
      }
    } catch {}
  }

  if (reqRole === 'ADMIN' && aMatch) return { account: aMatch, role: 'ADMIN' };
  if (reqRole === 'TEACHER' && tMatch) return { account: tMatch, role: 'TEACHER' };
  if (tMatch) return { account: tMatch, role: 'TEACHER' };
  if (aMatch) return { account: aMatch, role: 'ADMIN' };
  return null;
}

// 1. Send 6-Digit Email Password Reset Code ("Forgot Password?")
app.post('/api/auth/forgot-password/send-code', async (req, res) => {
  const ipKey = getClientIp(req);
  const ipLimit = checkLoginRateLimit(`fp_send_${ipKey}`);
  if (!ipLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many password reset requests. Please wait a minute.' });
  }
  recordLoginFailure(`fp_send_${ipKey}`);

  const identifier = req.body?.identifier || req.body?.email || req.body?.username;
  const preferredRole = req.body?.role;
  if (!identifier || typeof identifier !== 'string' || !identifier.trim()) {
    return res.status(400).json({ success: false, error: 'Please enter your username or registered email address.' });
  }

  const found = await findAccountForPasswordReset(identifier, preferredRole);
  if (!found) {
    return res.status(404).json({
      success: false,
      error: 'No account found with that username or email address.'
    });
  }

  const { account, role } = found;
  if (role === 'TEACHER' && (account.isDisabled === true || account.status === 'DISABLED')) {
    return res.status(403).json({ success: false, error: 'This account has been disabled. Contact your administrator.' });
  }
  if (role === 'TEACHER' && account.approvalStatus === 'REJECTED') {
    return res.status(403).json({ success: false, error: 'This account was rejected by school administration.' });
  }

  const accountEmail = String(account.contactEmail || account.adminEmail || account.email || '').trim().toLowerCase();
  if (!isValidEmailAddress(accountEmail)) {
    return res.status(400).json({
      success: false,
      code: 'NO_EMAIL_ON_FILE',
      error: 'No email address is registered on this account. Switch to Admin Recovery Code or contact your school administrator.'
    });
  }

  const accountKey = `${role}:${account.id}`;
  if (passwordResetLocks.has(accountKey)) {
    return res.status(429).json({
      success: false,
      error: 'A password reset code is already being dispatched for this account. Please wait.'
    });
  }

  const now = Date.now();
  pruneExpiredOtpMaps(now);
  const existingReset = pendingPasswordResets.get(accountKey);
  if (existingReset && (now - existingReset.lastSentAt) < 30000) {
    const secondsLeft = Math.ceil((30000 - (now - existingReset.lastSentAt)) / 1000);
    return res.status(429).json({
      success: false,
      error: `Please wait ${secondsLeft}s before requesting another password reset code.`
    });
  }

  passwordResetLocks.add(accountKey);
  try {
    const code = crypto.randomInt(100000, 1000000).toString();
    const mailResult = await sendPasswordResetEmail(
      accountEmail,
      code,
      account.name || account.username,
      role
    );

    if (!mailResult.success) {
      pendingPasswordResets.delete(accountKey);
      savePendingPasswordResets(pendingPasswordResets);
      return res.status(502).json({
        success: false,
        error: mailResult.error || 'Failed to send password reset code email. Please try again.'
      });
    }

    const record: PendingPasswordReset = {
      accountKey,
      targetId: account.id,
      role,
      username: (account.username || '').trim().toLowerCase(),
      email: accountEmail,
      codeHash: hashOtpCode(CREDENTIAL_VAULT_KEY, 'PWD_RESET', accountEmail, code),
      expiresAt: now + 15 * 60 * 1000,
      attempts: 0,
      lastSentAt: now
    };
    pendingPasswordResets.set(accountKey, record);

    await updateOtaStoreListInFirestore('ota_pending_password_resets_v1', (list: any[]) => {
      const filtered = list.filter((i: any) => i && i.accountKey !== accountKey && i.expiresAt > now);
      filtered.push(record);
      return filtered;
    });

    const maskedEmail = maskEmailAddress(accountEmail);
    return res.json({
      success: true,
      accountId: account.id,
      role,
      maskedEmail,
      sender: mailResult.sender,
      transport: mailResult.transport,
      message: `A 6-digit password reset code has been sent to ${maskedEmail}.`
    });
  } finally {
    passwordResetLocks.delete(accountKey);
  }
});

// Helper to resolve pending reset record (memory + Firestore cold fallback)
async function loadPendingPasswordReset(accountKey: string): Promise<PendingPasswordReset | undefined> {
  const now = Date.now();
  let record = pendingPasswordResets.get(accountKey);
  if (record && record.expiresAt > now) return record;

  if (!shouldAllowDirectFirestoreFallbackRead()) return undefined;
  try {
    const payload = await getOtaStoreDocFromFirestore('ota_pending_password_resets_v1');
    if (Array.isArray(payload)) {
      const found = payload.find((i: any) => i && i.accountKey === accountKey && i.expiresAt > now);
      if (found) {
        pendingPasswordResets.set(accountKey, found);
        return found;
      }
    }
  } catch {}
  return undefined;
}

// 2. Verify 6-Digit Email Password Reset Code
app.post('/api/auth/forgot-password/verify-code', async (req, res) => {
  const ipKey = getClientIp(req);
  const ipLimit = checkLoginRateLimit(`fp_verify_${ipKey}`);
  if (!ipLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many reset code attempts. Please wait a minute.' });
  }
  const { identifier, accountId, role, code } = req.body || {};
  const cleanCode = typeof code === 'string' ? code.trim() : '';
  if (!/^\d{6}$/.test(cleanCode)) {
    recordLoginFailure(`fp_verify_${ipKey}`);
    return res.status(400).json({ success: false, error: 'Please enter the 6-digit reset code sent to your email.' });
  }

  let resolvedRole: 'TEACHER' | 'ADMIN' | undefined =
    role === 'ADMIN' || role === 'TEACHER' ? role : undefined;
  let resolvedId = typeof accountId === 'string' ? accountId.trim() : '';

  if ((!resolvedId || !resolvedRole) && identifier) {
    const found = await findAccountForPasswordReset(String(identifier), role);
    if (found) {
      resolvedId = found.account.id;
      resolvedRole = found.role;
    }
  }

  if (!resolvedId || !resolvedRole) {
    return res.status(404).json({ success: false, error: 'Account not found. Please request a new reset code.' });
  }

  const accountKey = `${resolvedRole}:${resolvedId}`;
  const record = await loadPendingPasswordReset(accountKey);
  if (!record) {
    return res.status(400).json({ success: false, error: 'No active reset code found. Please request a new code.' });
  }

  if (Date.now() > record.expiresAt) {
    pendingPasswordResets.delete(accountKey);
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({ success: false, error: 'Password reset code has expired. Please request a new one.' });
  }

  if (record.attempts >= 5) {
    pendingPasswordResets.delete(accountKey);
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({ success: false, error: 'Too many invalid attempts. Please request a new reset code.' });
  }

  const isValid = verifyHashedOtpCode(CREDENTIAL_VAULT_KEY, 'PWD_RESET', record.email, cleanCode, record.codeHash);
  if (!isValid) {
    record.attempts++;
    if (record.attempts >= 5) {
      pendingPasswordResets.delete(accountKey);
      const now = Date.now();
      await updateOtaStoreListInFirestore('ota_pending_password_resets_v1', (list: any[]) =>
        list.filter((i: any) => i && i.accountKey !== accountKey && i.expiresAt > now)
      );
      return res.status(400).json({
        success: false,
        error: 'Too many invalid attempts. Please request a new reset code.'
      });
    }
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({
      success: false,
      error: `Invalid reset code. ${Math.max(0, 5 - record.attempts)} attempt(s) remaining.`
    });
  }

  return res.json({
    success: true,
    verified: true,
    accountId: resolvedId,
    role: resolvedRole,
    resetMode: 'EMAIL_CODE',
    message: 'Reset code verified. Enter your new password.'
  });
});

// 3. Complete Password Reset with Verified 6-Digit Email Code
app.post('/api/auth/forgot-password/reset', async (req, res) => {
  const ipKey = getClientIp(req);
  const ipLimit = checkLoginRateLimit(`fp_reset_${ipKey}`);
  if (!ipLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many reset attempts. Please wait a minute.' });
  }
  recordLoginFailure(`fp_reset_${ipKey}`);
  const { identifier, accountId, role, code, newPassword } = req.body || {};
  const cleanCode = typeof code === 'string' ? code.trim() : '';
  const rawPass = typeof newPassword === 'string' ? newPassword : String(newPassword || '');

  if (!/^\d{6}$/.test(cleanCode)) {
    return res.status(400).json({ success: false, error: 'A valid 6-digit email reset code is required.' });
  }
  if (rawPass.length < 6) {
    return res.status(400).json({ success: false, error: 'Password must be at least 6 characters long.' });
  }

  let resolvedRole: 'TEACHER' | 'ADMIN' | undefined =
    role === 'ADMIN' || role === 'TEACHER' ? role : undefined;
  let resolvedId = typeof accountId === 'string' ? accountId.trim() : '';

  if ((!resolvedId || !resolvedRole) && identifier) {
    const found = await findAccountForPasswordReset(String(identifier), role);
    if (found) {
      resolvedId = found.account.id;
      resolvedRole = found.role;
    }
  }

  if (!resolvedId || !resolvedRole) {
    return res.status(404).json({ success: false, error: 'Account not found.' });
  }

  if (resolvedRole === 'ADMIN' && (rawPass === 'admin123' || rawPass === 'admin' || rawPass.toLowerCase() === 'password')) {
    return res.status(400).json({ success: false, error: 'Security Violation: Choose a stronger administrator password.' });
  }

  const accountKey = `${resolvedRole}:${resolvedId}`;
  const record = await loadPendingPasswordReset(accountKey);
  if (!record || Date.now() > record.expiresAt) {
    pendingPasswordResets.delete(accountKey);
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({ success: false, error: 'Reset code expired or missing. Please request a new code.' });
  }

  if (record.attempts >= 5) {
    pendingPasswordResets.delete(accountKey);
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({ success: false, error: 'Too many failed attempts. Please request a new reset code.' });
  }

  const isValid = verifyHashedOtpCode(CREDENTIAL_VAULT_KEY, 'PWD_RESET', record.email, cleanCode, record.codeHash);
  if (!isValid) {
    record.attempts++;
    savePendingPasswordResets(pendingPasswordResets);
    return res.status(400).json({
      success: false,
      error: `Invalid reset code. ${Math.max(0, 5 - record.attempts)} attempt(s) remaining.`
    });
  }

  // Consume OTP atomically so it can never be reused
  pendingPasswordResets.delete(accountKey);
  const now = Date.now();
  await updateOtaStoreListInFirestore('ota_pending_password_resets_v1', (list: any[]) =>
    list.filter((i: any) => i && i.accountKey !== accountKey && i.expiresAt > now)
  );

  if (resolvedRole === 'TEACHER') {
    const teachersObj = store.keys['ota_teachers_v3'] || [];
    const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
    const teacher = teacherList.find((t: any) => t && t.id === resolvedId);
    if (!teacher) {
      return res.status(404).json({ success: false, error: 'Teacher account no longer exists.' });
    }
    teacher.password = bcrypt.hashSync(rawPass, 10);
    teacher.recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    teacher.mustChangePassword = false;
    upsertServerVaultEntry(teacher, 'TEACHER');
    clearLoginRateLimitsForIdentifiers([teacher.username, teacher.contactEmail, teacher.email]);
    saveStoreToDisk();
    try {
      await syncTeachersAndVaultToFirestore();
    } catch {}
    return res.json({ success: true, message: 'Password reset successful. You may now log in.' });
  }

  const adminsObj = store.keys['ota_admins'] || [];
  const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  const admin = adminList.find((a: any) => a && a.id === resolvedId);
  if (!admin) {
    return res.status(404).json({ success: false, error: 'Administrator account no longer exists.' });
  }
  admin.password = bcrypt.hashSync(rawPass, 10);
  admin.recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  admin.mustChangePassword = false;
  upsertServerVaultEntry(admin, 'ADMIN');
  clearLoginRateLimitsForIdentifiers([admin.username, admin.adminEmail, admin.contactEmail, admin.email]);
  saveStoreToDisk();
  try {
    await syncOtaStoreDocToFirestore('ota_admins', adminList.map(sanitizeAdminRecord));
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
  } catch {}
  return res.json({ success: true, message: 'Password reset successful. You may now log in.' });
});

// Secure Account Recovery Endpoints (Admin-Escrowed Recovery Key Fallback for Teachers & Admins)
app.post('/api/auth/recover-account', (req, res) => {
  const ipKey = getClientIp(req);
  const ipLimit = checkLoginRateLimit(`rec_acct_${ipKey}`);
  if (!ipLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many recovery attempts. Please wait a minute.' });
  }

  const { username, recoveryCode } = req.body;
  if (!username || !recoveryCode) {
    recordLoginFailure(`rec_acct_${ipKey}`);
    return res.status(400).json({ success: false, error: 'Username/Email and recovery code are required.' });
  }

  const cleanUser = String(username).trim().toLowerCase();
  const cleanCode = String(recoveryCode).trim().toUpperCase();

  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) =>
    t && ((t.username || '').toLowerCase() === cleanUser || (t.contactEmail || t.email || '').toLowerCase() === cleanUser)
  );
  const teacherRecoveryCode = teacher ? (teacher.recoveryCode || serverVault[teacher.id]?.recoveryCode) : undefined;

  if (teacher && teacherRecoveryCode && timingSafeEqualStrings(teacherRecoveryCode.toUpperCase(), cleanCode)) {
    recordLoginSuccess(`rec_acct_${ipKey}`);
    return res.json({ success: true, teacherId: teacher.id, role: 'TEACHER', message: 'Recovery code verified.' });
  }

  const adminsObj = store.keys['ota_admins'] || [];
  const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  const admin = adminList.find((a: any) =>
    a && ((a.username || '').toLowerCase() === cleanUser || (a.adminEmail || a.contactEmail || a.email || '').toLowerCase() === cleanUser)
  );
  const adminRecoveryCode = admin ? (admin.recoveryCode || serverVault[admin.id]?.recoveryCode) : undefined;

  if (admin && adminRecoveryCode && timingSafeEqualStrings(adminRecoveryCode.toUpperCase(), cleanCode)) {
    recordLoginSuccess(`rec_acct_${ipKey}`);
    return res.json({ success: true, adminId: admin.id, role: 'ADMIN', message: 'Recovery code verified.' });
  }

  recordLoginFailure(`rec_acct_${ipKey}`);
  return res.status(401).json({ success: false, error: 'Invalid recovery code or account not found.' });
});

app.post('/api/auth/reset-password-recovery', async (req, res) => {
  const ipKey = getClientIp(req);
  const ipLimit = checkLoginRateLimit(`rec_reset_${ipKey}`);
  if (!ipLimit.allowed) {
    return res.status(429).json({ success: false, error: 'Too many recovery reset attempts. Please wait a minute.' });
  }
  recordLoginFailure(`rec_reset_${ipKey}`);
  const { teacherId, adminId, recoveryCode, newPassword } = req.body;
  const targetId = teacherId || adminId;
  if (!targetId || !recoveryCode || typeof newPassword === 'undefined') {
    return res.status(400).json({ success: false, error: 'Missing required recovery parameters.' });
  }

  const rawPass = typeof newPassword === 'string' ? newPassword : String(newPassword);
  if (rawPass.length < 6) {
    return res.status(400).json({ success: false, error: 'Password must be at least 6 characters.' });
  }

  const cleanCode = String(recoveryCode).trim().toUpperCase();

  // 1. Check Teachers
  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) => t && t.id === targetId);
  const storedTeacherCode = teacher ? (teacher.recoveryCode || serverVault[teacher.id]?.recoveryCode) : undefined;

  if (teacher && storedTeacherCode && storedTeacherCode.toUpperCase() === cleanCode) {
    teacher.password = bcrypt.hashSync(rawPass, 10);
    teacher.recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    teacher.mustChangePassword = false;
    upsertServerVaultEntry(teacher, 'TEACHER');
    clearLoginRateLimitsForIdentifiers([teacher.username, teacher.contactEmail, teacher.email]);
    saveStoreToDisk();
    try {
      await syncTeachersAndVaultToFirestore();
    } catch {}
    return res.json({ success: true, message: 'Password reset successful. You may now log in.' });
  }

  // 2. Check Admins
  const adminsObj = store.keys['ota_admins'] || [];
  const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  const admin = adminList.find((a: any) => a && (a.id === targetId || a.username === targetId));
  const storedAdminCode = admin ? (admin.recoveryCode || serverVault[admin.id]?.recoveryCode) : undefined;

  if (admin && storedAdminCode && storedAdminCode.toUpperCase() === cleanCode) {
    admin.password = bcrypt.hashSync(rawPass, 10);
    admin.recoveryCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    admin.mustChangePassword = false;
    upsertServerVaultEntry(admin, 'ADMIN');
    clearLoginRateLimitsForIdentifiers([admin.username, admin.adminEmail, admin.contactEmail, admin.email]);
    saveStoreToDisk();
    try {
      await syncOtaStoreDocToFirestore('ota_admins', adminList.map(sanitizeAdminRecord));
      await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
    } catch {}
    return res.json({ success: true, message: 'Password reset successful. You may now log in.' });
  }

  return res.status(401).json({ success: false, error: 'Invalid recovery credentials.' });
});

// Developer Endpoints for Recovery Code Escrow (Protected by Developer Master Key)
app.get('/api/developer/teachers', requireDeveloper, (req, res) => {
  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const devTeachers = teacherList
    .filter((t: any) => t && !isSyntheticTestTeacher(t))
    .map((t: any) => {
      const { password, ...safe } = t;
      return safe;
    });

  const adminsObj = store.keys['ota_admins'] || [];
  const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
  let vaultUpdated = false;
  const devAdmins = adminList
    .filter((a: any) => a && a.id)
    .map((a: any) => {
      let code = a.recoveryCode || serverVault[a.id]?.recoveryCode;
      if (!code) {
        code = crypto.randomBytes(4).toString('hex').toUpperCase();
        a.recoveryCode = code;
        upsertServerVaultEntry(a, 'ADMIN');
        vaultUpdated = true;
      }
      const { password, ...safe } = a;
      return { ...safe, recoveryCode: code };
    });
  if (vaultUpdated) {
    saveStoreToDisk();
    syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)).catch(() => {});
  }

  const now = Date.now();
  const pendingVerifications = Array.from(pendingEmailVerifications.values())
    .filter((p: any) => p && p.expiresAt > now)
    .map((p: any) => {
      let escrowCode = p.code || '';
      if (!escrowCode && p.codeEncrypted?.encrypted) {
        escrowCode = decryptVault(p.codeEncrypted)?.code || 'HASHED';
      }
      return {
        email: p.email,
        name: p.name,
        username: p.username,
        code: escrowCode,
        expiresAt: p.expiresAt,
        createdAt: p.createdAt || p.lastSentAt
      };
    });
  return res.json({
    success: true,
    developerEmail: DEVELOPER_EMAIL,
    teachers: devTeachers,
    admins: devAdmins,
    pendingVerifications
  });
});

app.post('/api/developer/regenerate-recovery-code', requireDeveloper, async (req, res) => {
  const { teacherId, adminId } = req.body || {};

  if (adminId) {
    const adminsObj = store.keys['ota_admins'] || [];
    const adminList: any[] = Array.isArray(adminsObj) ? adminsObj : Object.values(adminsObj);
    const admin = adminList.find((a: any) => a && (a.id === adminId || a.username === adminId));
    if (!admin) {
      return res.status(404).json({ success: false, error: 'Administrator not found' });
    }
    const newCode = crypto.randomBytes(4).toString('hex').toUpperCase();
    admin.recoveryCode = newCode;
    upsertServerVaultEntry(admin, 'ADMIN');
    saveStoreToDisk();
    try {
      await syncOtaStoreDocToFirestore('ota_admins', adminList.map(sanitizeAdminRecord));
      await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
    } catch {}
    return res.json({ success: true, adminId: admin.id, recoveryCode: newCode });
  }

  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const teacher = teacherList.find((t: any) => t && t.id === teacherId);
  if (!teacher) {
    return res.status(404).json({ success: false, error: 'Teacher not found' });
  }
  const newCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  teacher.recoveryCode = newCode;
  await syncTeachersAndVaultToFirestore(teacherList);
  return res.json({ success: true, teacherId, recoveryCode: newCode });
});

// Reset storage on server
app.post('/api/sync/reset', (req, res, next) => {
  if (verifyDeveloperAccess(req)) {
    return next();
  }
  return requireAuth(req, res, next);
}, async (req, res) => {
  Object.keys(serverVault).forEach(k => delete serverVault[k]);
  store = {
    version: Date.now(),
    keys: {}
  };
  seedDefaultStoreData();
  populateServerVaultFromMemory();

  // Explicitly set clean Revision #1 metadata
  const baselineMeta = {
    revisionId: 1,
    publishedAt: Date.now(),
    publishedBy: 'System Baseline',
    status: 'PUBLISHED'
  };
  store.keys['ota_timetable_metadata_v1'] = baselineMeta;
  if (store.keys['ota_timetable_v2'] && typeof store.keys['ota_timetable_v2'] === 'object') {
    store.keys['ota_timetable_v2']._revisionId = 1;
  }
  delete store.keys['ota_timetable_draft_v1'];
  delete store.keys['ota_history_v2'];
  store.keys['ota_notifications_v2'] = [];

  // Multi-device Cloud Sync fresh baseline to Firestore
  try {
    await deleteOtaStoreDocFromFirestore('ota_timetable_draft_v1');
    await deleteOtaStoreDocFromFirestore('ota_history_v2');
    const sanitized = getSanitizedKeys('ADMIN');
    for (const [k, val] of Object.entries(sanitized)) {
      await syncOtaStoreDocToFirestore(k, val);
    }
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
  } catch (err) {}

  broadcastToClients('reset', { version: store.version, keys: getSanitizedKeys('ADMIN') });
  res.json({ success: true, version: store.version, message: 'System cleanly reset to factory defaults.' });
});

// Developer API Endpoints (Server-side DEVELOPER_PASSPHRASE env override, or permanent bcrypt-hashed Firestore claim)
app.get('/api/developer/status', (_req, res) => {
  const mode = getDeveloperAuthMode();
  return res.json({
    success: true,
    enabled: mode !== 'none',
    setupRequired: mode === 'none',
    configuredSource: mode,
    adminUsername: mode === 'stored'
      ? (storedDeveloperAuth?.username || DEFAULT_DEVELOPER_ADMIN_USERNAME)
      : DEFAULT_DEVELOPER_ADMIN_USERNAME,
  });
});

app.post('/api/developer/setup', async (req, res) => {
  if (isEnvDeveloperPassphraseActive()) {
    return res.status(409).json({
      success: false,
      error: 'Developer access is already managed by the server DEVELOPER_PASSPHRASE setting.',
    });
  }
  if (storedDeveloperAuth && storedDeveloperAuth.passwordHash) {
    return res.status(409).json({
      success: false,
      error: 'Default developer admin is already claimed. Sign in with your developer passphrase.',
    });
  }
  if (devSetupInFlight) {
    return res.status(409).json({
      success: false,
      error: 'Developer admin setup is already in progress. Please wait a moment.',
    });
  }

  const ipKey = getClientIp(req);
  const rateLimit = checkLoginRateLimit(`dev_setup_${ipKey}`);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      success: false,
      error: 'Too many setup attempts. Please wait before trying again.',
    });
  }

  const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
  const username = rawUsername || DEFAULT_DEVELOPER_ADMIN_USERNAME;
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';

  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    return res.status(400).json({
      success: false,
      error: 'Developer admin username must be 3–40 characters (letters, numbers, dots, underscores, or hyphens).',
    });
  }
  if (password.length < 8) {
    return res.status(400).json({
      success: false,
      error: 'Choose a developer passphrase of at least 8 characters.',
    });
  }

  devSetupInFlight = true;
  try {
    // Double-check Firestore before claiming so concurrent restarts cannot overwrite an existing claim
    const existingDoc = await getOtaStoreDocFromFirestore('ota_developer_auth_v1').catch(() => null);
    if (existingDoc && typeof existingDoc.passwordHash === 'string' && existingDoc.passwordHash.length > 0) {
      storedDeveloperAuth = {
        username: typeof existingDoc.username === 'string' && existingDoc.username.trim() ? existingDoc.username.trim() : DEFAULT_DEVELOPER_ADMIN_USERNAME,
        passwordHash: existingDoc.passwordHash,
        claimedAt: Number(existingDoc.claimedAt) || Date.now(),
        updatedAt: Number(existingDoc.updatedAt) || Date.now(),
      };
      return res.status(409).json({
        success: false,
        error: 'Default developer admin is already claimed. Sign in with your developer passphrase.',
      });
    }

    const now = Date.now();
    const passwordHash = await bcrypt.hash(password, 10);
    const record: StoredDeveloperAuth = {
      username,
      passwordHash,
      claimedAt: now,
      updatedAt: now,
    };

    const synced = await syncOtaStoreDocToFirestore('ota_developer_auth_v1', record);
    storedDeveloperAuth = record;
    recordLoginSuccess(`dev_setup_${ipKey}`);

    const developerToken = jwt.sign(
      { role: 'DEVELOPER', username: record.username, email: DEVELOPER_EMAIL || undefined, issuedAt: now },
      JWT_SECRET,
      { expiresIn: '30m' }
    );
    return res.json({
      success: true,
      authorized: true,
      developerToken,
      adminUsername: record.username,
      persistedToFirestore: Boolean(synced),
      expiresInSeconds: 1800,
    });
  } catch (err: any) {
    recordLoginFailure(`dev_setup_${ipKey}`);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Could not complete developer admin setup.',
    });
  } finally {
    devSetupInFlight = false;
  }
});

app.post('/api/developer/verify', async (req, res) => {
  const mode = getDeveloperAuthMode();
  if (mode === 'none') {
    return res.status(503).json({
      success: false,
      setupRequired: true,
      error: 'No developer passphrase has been set yet. Complete the one-time setup for the default developer admin.',
    });
  }
  const ipKey = getClientIp(req);
  const rateLimit = checkLoginRateLimit(`dev_${ipKey}`);
  if (!rateLimit.allowed) {
    return res.status(429).json({
      success: false,
      error: 'Too many developer login attempts. Please wait before trying again.'
    });
  }
  const { password, username } = req.body || {};
  if (typeof password !== 'string' || password.length === 0) {
    recordLoginFailure(`dev_${ipKey}`);
    return res.status(401).json({ success: false, error: 'Unauthorized developer passphrase' });
  }

  let authorized = false;
  let resolvedUsername = DEFAULT_DEVELOPER_ADMIN_USERNAME;

  if (mode === 'env') {
    authorized = timingSafeEqualStrings(password, DEVELOPER_PASSPHRASE);
  } else if (mode === 'stored' && storedDeveloperAuth) {
    resolvedUsername = storedDeveloperAuth.username || DEFAULT_DEVELOPER_ADMIN_USERNAME;
    const suppliedUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const usernameOk = !suppliedUsername || suppliedUsername === resolvedUsername.toLowerCase();
    if (usernameOk) {
      authorized = await bcrypt.compare(password, storedDeveloperAuth.passwordHash).catch(() => false);
    }
  }

  if (authorized) {
    recordLoginSuccess(`dev_${ipKey}`);
    const developerToken = jwt.sign(
      { role: 'DEVELOPER', username: resolvedUsername, email: DEVELOPER_EMAIL || undefined, issuedAt: Date.now() },
      JWT_SECRET,
      { expiresIn: '30m' }
    );
    return res.json({
      success: true,
      authorized: true,
      developerToken,
      adminUsername: resolvedUsername,
      expiresInSeconds: 1800,
    });
  }
  recordLoginFailure(`dev_${ipKey}`);
  return res.status(401).json({ success: false, error: 'Unauthorized developer credentials' });
});

app.post('/api/developer/reset-all', requireDeveloper, async (req, res) => {

  Object.keys(serverVault).forEach(k => delete serverVault[k]);
  store = {
    version: Date.now(),
    keys: {}
  };
  seedDefaultStoreData();
  populateServerVaultFromMemory();

  const baselineMeta = {
    revisionId: 1,
    publishedAt: Date.now(),
    publishedBy: 'System Baseline',
    status: 'PUBLISHED'
  };
  store.keys['ota_timetable_metadata_v1'] = baselineMeta;
  if (store.keys['ota_timetable_v2'] && typeof store.keys['ota_timetable_v2'] === 'object') {
    store.keys['ota_timetable_v2']._revisionId = 1;
  }
  delete store.keys['ota_timetable_draft_v1'];
  delete store.keys['ota_history_v2'];
  store.keys['ota_notifications_v2'] = [];

  // Purge obsolete and sync fresh baseline to Firestore
  try {
    await deleteOtaStoreDocFromFirestore('ota_timetable_draft_v1');
    await deleteOtaStoreDocFromFirestore('ota_history_v2');
    const sanitized = getSanitizedKeys('ADMIN');
    for (const [k, val] of Object.entries(sanitized)) {
      await syncOtaStoreDocToFirestore(k, val);
    }
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
  } catch (err) {}

  broadcastToClients('reset', { version: store.version, keys: getSanitizedKeys('ADMIN') });
  res.json({ success: true, version: store.version, message: 'All application data has been wiped and reset to factory defaults.' });
});

// 1-Click School Handover Setup: Draft 0, No Published Timetable Yet, 0 Inbox Mails/Communications
app.post('/api/developer/prepare-school-ready', requireDeveloper, async (req, res) => {
  const { clearTeachers } = req.body || {};

  // Ensure core school configuration (classes, subjects, rooms, settings, schools, admins) is intact
  seedDefaultStoreData();

  // 1. Remove published & draft timetables cleanly (No published timetable yet)
  delete store.keys['ota_timetable_v2'];
  delete store.keys['ota_timetable_draft_v1'];
  delete store.keys['app_state'];

  // 2. Set authoritative revision to Draft 0
  const draftZeroMeta = {
    revisionId: 0,
    publishedAt: 0,
    publishedBy: '',
    status: 'DRAFT'
  };
  store.keys['ota_timetable_metadata_v1'] = draftZeroMeta;

  // 3. Clear all inbox mails, notifications, swap requests, absences, chat, audit logs, history, exams, & pending OTPs
  store.keys['ota_history_v2'] = [];
  store.keys['ota_notifications_v2'] = [];
  store.keys['ota_requests_v2'] = [];
  store.keys['ota_absences_v1'] = [];
  store.keys['ota_chat_messages'] = [];
  store.keys['ota_audit_logs_v1'] = [];
  store.keys['ota_exams'] = [];
  store.keys['ota_pending_verifications_v1'] = [];
  pendingEmailVerifications.clear();

  // 4. Clean faculty list (always purge synthetic/test accounts; optionally clear all teachers if requested)
  if (clearTeachers === true) {
    store.keys['ota_teachers_v3'] = [];
    for (const vKey of Object.keys(serverVault)) {
      if (serverVault[vKey]?.role === 'TEACHER') {
        delete serverVault[vKey];
      }
    }
  } else {
    const rawTeachers = Array.isArray(store.keys['ota_teachers_v3'])
      ? store.keys['ota_teachers_v3']
      : Object.values(store.keys['ota_teachers_v3'] || {});
    const cleanTeachers = rawTeachers.filter((t: any) => t && !isSyntheticTestTeacher(t));
    store.keys['ota_teachers_v3'] = cleanTeachers;
    const validTeacherIds = new Set(cleanTeachers.map((t: any) => t.id));
    for (const [vKey, vEntry] of Object.entries(serverVault)) {
      if (vEntry?.role === 'TEACHER' && !validTeacherIds.has(vKey)) {
        delete serverVault[vKey];
      }
    }
  }

  store.version = Date.now();

  // 5. Persist everything atomically to Cloud Firestore
  try {
    await Promise.all([
      deleteOtaStoreDocFromFirestore('ota_timetable_v2'),
      deleteOtaStoreDocFromFirestore('ota_timetable_draft_v1'),
      deleteOtaStoreDocFromFirestore('app_state'),
      syncOtaStoreDocToFirestore('ota_timetable_metadata_v1', draftZeroMeta),
      syncOtaStoreDocToFirestore('ota_history_v2', []),
      syncOtaStoreDocToFirestore('ota_notifications_v2', []),
      syncOtaStoreDocToFirestore('ota_requests_v2', []),
      syncOtaStoreDocToFirestore('ota_absences_v1', []),
      syncOtaStoreDocToFirestore('ota_chat_messages', []),
      syncOtaStoreDocToFirestore('ota_audit_logs_v1', []),
      syncOtaStoreDocToFirestore('ota_exams', []),
      syncOtaStoreDocToFirestore('ota_pending_verifications_v1', []),
      syncTeachersAndVaultToFirestore(store.keys['ota_teachers_v3'])
    ]);
  } catch (err: any) {
    console.error('[Prepare School Ready] Firestore sync error:', err);
    return res.status(500).json({ success: false, error: 'Failed syncing clean school state to Firestore: ' + (err?.message || 'Error') });
  }

  broadcastToClients('reset', { version: store.version, keys: getSanitizedKeys('ADMIN') });

  const teachersCount = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'].length : 0;
  return res.json({
    success: true,
    version: store.version,
    revisionId: 0,
    teachersRemaining: teachersCount,
    message: `App prepared for school handover: Draft #0, no published timetable, 0 inbox messages (${teachersCount} faculty kept).`
  });
});

app.post('/api/developer/selective-purge', requireDeveloper, async (req, res) => {
  const { target } = req.body || {};

  store.version = Date.now();
  const changedKeys: Record<string, any> = {};
  if (target === 'timetable') {
    delete store.keys['ota_timetable_v2'];
    delete store.keys['ota_history_v2'];
    await deleteOtaStoreDocFromFirestore('ota_timetable_v2');
    await deleteOtaStoreDocFromFirestore('ota_history_v2');
    changedKeys['ota_timetable_v2'] = null;
    changedKeys['ota_history_v2'] = null;
  } else if (target === 'teachers') {
    store.keys['ota_teachers_v3'] = [];
    delete store.keys['ota_absences_v1'];
    delete store.keys['ota_requests_v2'];
    for (const [id, entry] of Object.entries(serverVault)) {
      if (entry?.role === 'TEACHER') delete serverVault[id];
    }
    await syncOtaStoreDocToFirestore('ota_teachers_v3', []);
    await syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault));
    await deleteOtaStoreDocFromFirestore('ota_absences_v1');
    await deleteOtaStoreDocFromFirestore('ota_requests_v2');
    changedKeys['ota_teachers_v3'] = [];
  } else if (target === 'draft') {
    delete store.keys['ota_timetable_draft_v1'];
    await deleteOtaStoreDocFromFirestore('ota_timetable_draft_v1');
    changedKeys['ota_timetable_draft_v1'] = null;
  } else if (target === 'requests') {
    store.keys['ota_requests_v2'] = [];
    store.keys['ota_absences_v1'] = [];
    await syncOtaStoreDocToFirestore('ota_requests_v2', []);
    await syncOtaStoreDocToFirestore('ota_absences_v1', []);
    changedKeys['ota_requests_v2'] = [];
    changedKeys['ota_absences_v1'] = [];
  } else if (target === 'curriculum') {
    store.keys['ota_subjects_v2'] = [...ALL_SUBJECTS];
    await syncOtaStoreDocToFirestore('ota_subjects_v2', store.keys['ota_subjects_v2']);
    changedKeys['ota_subjects_v2'] = store.keys['ota_subjects_v2'];
  } else if (target === 'chat') {
    store.keys['ota_chat_messages'] = [];
    await deleteOtaStoreDocFromFirestore('ota_chat_messages');
    changedKeys['ota_chat_messages'] = [];
  } else if (target === 'absences') {
    store.keys['ota_absences_v1'] = [];
    await syncOtaStoreDocToFirestore('ota_absences_v1', []);
    changedKeys['ota_absences_v1'] = [];
  } else if (target === 'requests_only') {
    store.keys['ota_requests_v2'] = [];
    await syncOtaStoreDocToFirestore('ota_requests_v2', []);
    changedKeys['ota_requests_v2'] = [];
  } else if (target === 'notifications') {
    store.keys['ota_notifications_v2'] = [];
    await deleteOtaStoreDocFromFirestore('ota_notifications_v2');
    changedKeys['ota_notifications_v2'] = [];
  } else if (target === 'audit_logs') {
    store.keys['ota_audit_logs_v1'] = [];
    await deleteOtaStoreDocFromFirestore('ota_audit_logs_v1');
    changedKeys['ota_audit_logs_v1'] = [];
  } else if (target === 'history') {
    store.keys['ota_history_v2'] = [];
    await deleteOtaStoreDocFromFirestore('ota_history_v2');
    changedKeys['ota_history_v2'] = [];
  } else if (target === 'all_app_activity') {
    store.keys['ota_chat_messages'] = [];
    store.keys['ota_absences_v1'] = [];
    store.keys['ota_requests_v2'] = [];
    store.keys['ota_notifications_v2'] = [];
    store.keys['ota_audit_logs_v1'] = [];
    await Promise.all([
      deleteOtaStoreDocFromFirestore('ota_chat_messages'),
      syncOtaStoreDocToFirestore('ota_absences_v1', []),
      syncOtaStoreDocToFirestore('ota_requests_v2', []),
      deleteOtaStoreDocFromFirestore('ota_notifications_v2'),
      deleteOtaStoreDocFromFirestore('ota_audit_logs_v1')
    ]);
    changedKeys['ota_chat_messages'] = [];
    changedKeys['ota_absences_v1'] = [];
    changedKeys['ota_requests_v2'] = [];
    changedKeys['ota_notifications_v2'] = [];
    changedKeys['ota_audit_logs_v1'] = [];
  } else if (target === 'logs') {
    store.keys['ota_audit_logs_v1'] = [];
    store.keys['ota_chat_messages'] = [];
    store.keys['ota_notifications_v2'] = [];
    await deleteOtaStoreDocFromFirestore('ota_audit_logs_v1');
    await deleteOtaStoreDocFromFirestore('ota_chat_messages');
    await deleteOtaStoreDocFromFirestore('ota_notifications_v2');
    changedKeys['ota_audit_logs_v1'] = [];
    changedKeys['ota_chat_messages'] = [];
    changedKeys['ota_notifications_v2'] = [];
  }

  broadcastToClients('update', { version: store.version, key: target, changedKeys });
  res.json({ success: true, target });
});

const DEV_CLEANUP_ALLOWLIST = new Set([
  'ota_chat_messages',
  'ota_absences_v1',
  'ota_requests_v2',
  'ota_notifications_v2',
  'ota_audit_logs_v1'
]);

const toCleanupList = (raw: any): any[] => {
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (raw && typeof raw === 'object') return Object.values(raw).filter(Boolean);
  return [];
};

app.get('/api/developer/cleanup-items', requireDeveloper, (_req, res) => {
  const chat = toCleanupList(store.keys['ota_chat_messages']);
  const absences = toCleanupList(store.keys['ota_absences_v1']);
  const requests = toCleanupList(store.keys['ota_requests_v2']);
  const notifications = toCleanupList(store.keys['ota_notifications_v2']);
  const auditLogs = toCleanupList(store.keys['ota_audit_logs_v1']);
  const history = toCleanupList(store.keys['ota_history_v2']);

  res.json({
    success: true,
    counts: {
      chat: chat.length,
      absences: absences.length,
      requests: requests.length,
      notifications: notifications.length,
      auditLogs: auditLogs.length,
      history: history.length
    },
    items: {
      ota_chat_messages: chat.slice(-100).reverse().map((m: any) => ({
        id: String(m.id || ''),
        title: String(m.senderName || 'Staff Member'),
        subtitle: String(m.content || m.message || m.text || ''),
        meta: String(m.senderRole || 'STAFF'),
        timestamp: Number(m.timestamp || 0)
      })),
      ota_absences_v1: absences.slice(0, 100).map((a: any) => ({
        id: String(a.id || ''),
        title: String(a.teacherName || 'Teacher'),
        subtitle: `${a.startDate || ''}${a.endDate ? ` → ${a.endDate}` : ''}${a.reason ? ` · ${a.reason}` : ''}`,
        meta: String(a.status || 'PENDING'),
        timestamp: Number(a.timestamp || a.createdAt || 0)
      })),
      ota_requests_v2: requests.slice(0, 100).map((r: any) => ({
        id: String(r.id || ''),
        title: String(r.teacherName || 'Teacher'),
        subtitle: String(r.message || r.reason || r.type || 'Schedule request'),
        meta: String(r.status || 'PENDING'),
        timestamp: Number(r.timestamp || r.createdAt || 0)
      })),
      ota_notifications_v2: notifications.slice(0, 100).map((n: any) => ({
        id: String(n.id || ''),
        title: String(n.title || 'Notification'),
        subtitle: String(n.message || ''),
        meta: String(n.category || n.type || 'INFO'),
        timestamp: Number(n.timestamp || 0)
      })),
      ota_audit_logs_v1: auditLogs.slice(0, 100).map((l: any) => ({
        id: String(l.id || ''),
        title: `${l.actorName || 'System'} · ${l.action || 'LOG'}`,
        subtitle: String(l.details || ''),
        meta: String(l.actorRole || 'SYSTEM'),
        timestamp: Number(l.timestamp || 0)
      }))
    }
  });
});

app.post('/api/developer/delete-record', requireDeveloper, async (req, res) => {
  const { key, id } = req.body || {};
  if (typeof key !== 'string' || !DEV_CLEANUP_ALLOWLIST.has(key)) {
    return res.status(400).json({ success: false, error: 'Collection is not allowed for individual cleanup.' });
  }
  if (typeof id !== 'string' || !id.trim()) {
    return res.status(400).json({ success: false, error: 'A valid record ID is required.' });
  }
  const targetId = id.trim();
  const currentList = toCleanupList(store.keys[key]);
  const nextList = currentList.filter((item: any) => String(item?.id || '') !== targetId);

  if (nextList.length === currentList.length) {
    return res.status(404).json({ success: false, error: 'Record not found.' });
  }

  store.version = Date.now();
  store.keys[key] = nextList;
  if (nextList.length === 0 && (key === 'ota_chat_messages' || key === 'ota_notifications_v2' || key === 'ota_audit_logs_v1')) {
    await deleteOtaStoreDocFromFirestore(key);
  } else {
    await syncOtaStoreDocToFirestore(key, nextList);
  }

  broadcastToClients('update', {
    version: store.version,
    key,
    item_id: targetId,
    isDelete: true,
    changedKeys: { [key]: nextList }
  });

  return res.json({ success: true, key, deletedId: targetId, remaining: nextList.length });
});

app.post('/api/developer/force-sync', requireDeveloper, async (req, res) => {
  const { direction } = req.body || {};

  try {
    if (direction === 'pull') {
      if (getFirestoreHealthState().quotaExceeded) {
        return res.status(503).json({
          success: false,
          code: 'AUTH_DATA_UNAVAILABLE',
          quotaExceeded: true,
          error: getDbUnavailableMessage(true),
        });
      }
      const hydRes = await hydrateStoreFromFirestore();
      if (!hydRes.success) {
        return res.status(503).json({
          success: false,
          quotaExceeded: !!hydRes.quotaExceeded,
          error: hydRes.quotaExceeded
            ? getDbUnavailableMessage(true)
            : 'Failed to reach Firestore to pull authoritative state.',
        });
      }
      clearFirebaseExplorerCache();
      broadcastToClients('init', { version: store.version, keys: getSanitizedKeys('ADMIN') });
    } else if (direction === 'push') {
      if (storeHydrationState !== 'hydrated') {
        return res.status(503).json({
          success: false,
          code: 'AUTH_DATA_UNAVAILABLE',
          error: 'Cannot push while database has not hydrated — blocked to protect existing timetables and accounts.',
        });
      }
      const sanitized = getSanitizedKeys();
      for (const [k, v] of Object.entries(sanitized)) {
        await syncOtaStoreDocToFirestore(k, v);
      }
      clearFirebaseExplorerCache();
    }
    res.json({ success: true, direction });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/developer/fix-stream-violations', requireDeveloper, async (_req, res) => {

  let cleanedSlots = 0;
  const timetable = store.keys['ota_timetable_v2'];
  const bcSubjectKeywords = ['ECONOMICS', 'YORUBA', 'COMMERCE', 'ACCOUNTING', 'BOOK KEEPING', 'STORE MANAGEMENT', 'LITERATURE', 'GOVERNMENT'];

  if (timetable && typeof timetable === 'object') {
    for (const classId in timetable) {
      const isScienceClass = /SS\d+A\d*/i.test(classId);
      if (!isScienceClass) continue;

      const days = timetable[classId];
      if (!days || typeof days !== 'object') continue;
      for (const day in days) {
        const periods = days[day];
        if (!periods || typeof periods !== 'object') continue;
        for (const period in periods) {
          const cell = periods[period];
          if (!cell) continue;

          const sId = (cell.subjectId || '').toLowerCase();
          const sName = (cell.subjectName || '').toUpperCase();
          const isBcSubject = sId === 'eco_sci' || sId === 'yor_sci' || sId.endsWith('_bc') ||
            bcSubjectKeywords.some(kw => sName.includes(kw));

          if (isBcSubject) {
            periods[period] = {
              subjectId: '',
              subjectName: 'Free',
              teacherId: '',
              teacherName: 'Unassigned',
              isCore: false,
              room: ''
            };
            cleanedSlots++;
          }
        }
      }
    }
  }

  // Also purge eco_sci and yor_sci from subjects
  if (store.keys['ota_subjects_v2']) {
    let subList: any[] = Array.isArray(store.keys['ota_subjects_v2'])
      ? store.keys['ota_subjects_v2']
      : Object.values(store.keys['ota_subjects_v2']);
    store.keys['ota_subjects_v2'] = subList.filter((s: any) => s && s.id !== 'eco_sci' && s.id !== 'yor_sci');
    syncOtaStoreDocToFirestore('ota_subjects_v2', store.keys['ota_subjects_v2']);
  }

  store.version = Date.now();
  saveStoreToDisk();
  syncOtaStoreDocToFirestore('ota_timetable_v2', store.keys['ota_timetable_v2']);
  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_timetable_v2: store.keys['ota_timetable_v2'],
      ota_subjects_v2: store.keys['ota_subjects_v2']
    }
  });

  return res.json({
    success: true,
    cleanedSlots,
    message: `Curriculum stream fix applied. Removed ${cleanedSlots} Commercial/BC subjects from Science classes.`
  });
});

app.post('/api/developer/purge-orphaned-teachers', requireDeveloper, async (_req, res) => {

  const teachersObj = store.keys['ota_teachers_v3'] || {};
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const validTeacherIds = new Set(teacherList.map((t: any) => t && t.id).filter(Boolean));

  let purgedCount = 0;
  const timetable = store.keys['ota_timetable_v2'];
  if (timetable && typeof timetable === 'object') {
    for (const classId in timetable) {
      const days = timetable[classId];
      if (!days || typeof days !== 'object') continue;
      for (const day in days) {
        const periods = days[day];
        if (!periods || typeof periods !== 'object') continue;
        for (const period in periods) {
          const cell = periods[period];
          if (!cell) continue;

          if (cell.teacherId && !validTeacherIds.has(cell.teacherId)) {
            cell.teacherId = '';
            cell.teacherName = 'Unassigned';
            purgedCount++;
          }
          if (Array.isArray(cell.teacherIds)) {
            cell.teacherIds = cell.teacherIds.filter((tid: string) => validTeacherIds.has(tid));
          }
        }
      }
    }
  }

  store.version = Date.now();
  saveStoreToDisk();
  syncOtaStoreDocToFirestore('ota_timetable_v2', store.keys['ota_timetable_v2']);
  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_timetable_v2: store.keys['ota_timetable_v2']
    }
  });

  return res.json({
    success: true,
    purgedCount,
    message: `Purged ${purgedCount} ghost/orphaned teacher slot assignments from timetable.`
  });
});

app.post('/api/developer/restore', requireDeveloper, async (req, res) => {
  const { keys, backupId } = req.body || {};
  if (typeof backupId === 'string' && backupId.trim()) {
    const restored = await restoreFromStoredBackup(backupId.trim(), 'Developer Console Restore');
    if (!restored.success) {
      return res.status(restored.statusCode || 400).json({ success: false, error: restored.error, errors: restored.errors });
    }
    return res.json(restored);
  }
  if (!keys || typeof keys !== 'object') {
    return res.status(400).json({ success: false, error: 'Invalid restore payload' });
  }
  const validation = validateRestorePayload(keys);
  if (!validation.valid) {
    return res.status(400).json({ success: false, error: validation.errors[0] || 'Restore payload validation failed', errors: validation.errors });
  }
  try {
    const preRestoreBkp = await createAndPersistBackup({
      createdBy: 'Developer Console',
      reason: 'PRE_RESTORE',
      note: 'Automatic verified checkpoint created before manual restore',
    });
    const restoredSnapshot = deepClone(keys);
    const prevTeachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : [];
    const prevAdmins = Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : [];
    const mergedKeys: Record<string, any> = { ...restoredSnapshot };
    for (const protectedMetaKey of ['ota_backup_index_v1', 'ota_recovery_logs_v1', 'ota_schema_state_v1', 'ota_migration_history_v1', 'ota_releases_v1', 'ota_release_acks_v1']) {
      if (mergedKeys[protectedMetaKey] === undefined && store.keys[protectedMetaKey] !== undefined) {
        mergedKeys[protectedMetaKey] = store.keys[protectedMetaKey];
      }
    }
    if (Array.isArray(mergedKeys['ota_teachers_v3'])) {
      mergedKeys['ota_teachers_v3'] = mergedKeys['ota_teachers_v3'].map((t: any) => rehydrateTeacherRecord(t, prevTeachers));
    }
    if (Array.isArray(mergedKeys['ota_admins'])) {
      mergedKeys['ota_admins'] = mergedKeys['ota_admins'].map((a: any) => rehydrateAdminRecord(a, prevAdmins));
    }
    store.keys = mergedKeys;
    ensureReleasesSeeded();
    runPasswordMigration();
    populateServerVaultFromMemory();
    store.version = Date.now();

    const sanitized = getSanitizedKeys('ADMIN');
    await Promise.all([
      ...Object.entries(sanitized).map(([k, v]) =>
        k === 'ota_teachers_v3'
          ? syncTeachersAndVaultToFirestore(v)
          : syncOtaStoreDocToFirestore(k, v)
      ),
      syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)),
      ...(Array.isArray(store.keys['ota_schools_v1'])
        ? store.keys['ota_schools_v1'].map((s: any) => syncSchoolDocToFirestore(s))
        : []),
    ]);

    await appendRecoveryLog(createRecoveryLogEntry({
      action: 'RESTORE_BACKUP',
      actor: 'Developer Console',
      backupId: preRestoreBkp?.backupId,
      preActionBackupId: preRestoreBkp?.backupId,
      targetVersion: store.keys['ota_schema_state_v1']?.appVersion || CURRENT_APP_VERSION,
      details: `Applied manual state restore after pre-restore checkpoint ${preRestoreBkp?.backupId || 'none'}.`,
      status: 'SUCCESS',
    }));

    broadcastToClients('reset', { version: store.version, keys: getSanitizedKeys('ADMIN') });
    return res.json({ success: true, preRestoreBackupId: preRestoreBkp?.backupId, warnings: validation.warnings });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Restore failed' });
  }
});

app.post('/api/developer/teacher-action', requireDeveloper, async (req, res) => {
  const { teacherId, action, newPassword, reason } = req.body || {};
  const teachersObj = store.keys['ota_teachers_v3'] || [];
  let teacherList: any[] = Array.isArray(teachersObj) ? [...teachersObj] : Object.values(teachersObj);
  const idx = teacherList.findIndex((t: any) => t && t.id === teacherId);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'Teacher not found' });
  }

  const target = { ...teacherList[idx] };
  let message = '';

  if (action === 'APPROVE') {
    target.isApproved = true;
    target.approvalStatus = 'APPROVED';
    delete target.rejectionReason;
    teacherList[idx] = target;
    message = `Approved teacher account: ${target.name}`;
  } else if (action === 'REJECT') {
    target.isApproved = false;
    target.approvalStatus = 'REJECTED';
    target.rejectionReason = reason || 'Rejected via Developer Console';
    teacherList[idx] = target;
    message = `Rejected teacher account: ${target.name}`;
  } else if (action === 'RESET_ONBOARDING') {
    target.isCompleted = false;
    teacherList[idx] = target;
    message = `Reset onboarding wizard for ${target.name}`;
  } else if (action === 'SET_PASSWORD') {
    const cleanPass = String(newPassword || '');
    if (cleanPass.length < 6) {
      return res.status(400).json({ success: false, error: 'Password must be at least 6 characters.' });
    }
    const hash = bcrypt.hashSync(cleanPass, 10);
    target.password = hash;
    target.mustChangePassword = false;
    teacherList[idx] = target;
    upsertServerVaultEntry(target, 'TEACHER');
    message = `Password updated for ${target.name} (@${target.username})`;
  } else if (action === 'DELETE') {
    teacherList = teacherList.filter((t: any) => t && t.id !== teacherId);
    delete serverVault[teacherId];
    const cleanGridSlots = (gridObj: any) => {
      if (!gridObj || typeof gridObj !== 'object') return;
      for (const cId in gridObj) {
        const days = gridObj[cId];
        if (!days || typeof days !== 'object') continue;
        for (const d in days) {
          const periods = days[d];
          if (!periods || typeof periods !== 'object') continue;
          for (const p in periods) {
            const cell = periods[p];
            if (!cell) continue;
            if (cell.teacherId === teacherId) {
              cell.teacherId = '';
              cell.teacherName = 'Unassigned';
            }
            if (Array.isArray(cell.teacherIds)) {
              cell.teacherIds = cell.teacherIds.filter((id: string) => id !== teacherId);
            }
          }
        }
      }
    };
    cleanGridSlots(store.keys['ota_timetable_v2']);
    cleanGridSlots(store.keys['ota_timetable_draft_v1']);
    message = `Deleted teacher ${target.name} (@${target.username}) and cleared timetable references`;
  } else {
    return res.status(400).json({ success: false, error: 'Unknown action' });
  }

  let autoBindRes = { publishedBoundCount: 0, draftBoundCount: 0, totalBoundCount: 0, changedKeys: {} as Record<string, any> };
  if (action === 'APPROVE') {
    autoBindRes = await autoBindTeacherToActiveTimetables(target);
    if (autoBindRes.publishedBoundCount > 0) {
      message += ` & bound to ${autoBindRes.publishedBoundCount} timetable slot(s)`;
    }
  }

  store.keys['ota_teachers_v3'] = teacherList;
  store.version = Date.now();
  await syncTeachersAndVaultToFirestore(teacherList);
  if (action === 'DELETE') {
    if (store.keys['ota_timetable_v2']) {
      await syncOtaStoreDocToFirestore('ota_timetable_v2', store.keys['ota_timetable_v2']);
    }
    if (store.keys['ota_timetable_draft_v1']) {
      await syncOtaStoreDocToFirestore('ota_timetable_draft_v1', store.keys['ota_timetable_draft_v1']);
    }
  }
  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_teachers_v3: teacherList.map((t: any) => sanitizeTeacherRecord(t, false)),
      ...(action === 'DELETE' && store.keys['ota_timetable_v2'] ? { ota_timetable_v2: store.keys['ota_timetable_v2'] } : {}),
      ...autoBindRes.changedKeys
    }
  });
  return res.json({ success: true, message, autoBoundCount: autoBindRes.publishedBoundCount });
});

app.post('/api/developer/purge-fake-teachers', requireDeveloper, async (_req, res) => {
  const teachersObj = store.keys['ota_teachers_v3'] || [];
  const teacherList: any[] = Array.isArray(teachersObj) ? teachersObj : Object.values(teachersObj);
  const removed = teacherList.filter((t: any) => isSyntheticTestTeacher(t));
  const kept = teacherList.filter((t: any) => !isSyntheticTestTeacher(t));
  const removedIds = new Set(removed.map((t: any) => t?.id).filter(Boolean));

  removedIds.forEach((id: string) => { delete serverVault[id]; });
  for (const [k, entry] of Object.entries(serverVault)) {
    if (entry?.role === 'TEACHER' && (k.startsWith('tch_demo_') || entry.username === 'adalovelace' || entry.username?.startsWith('sync_') || entry.username?.startsWith('matrix_'))) {
      delete serverVault[k];
    }
  }

  for (const [emailKey, p] of pendingEmailVerifications.entries()) {
    if (isSyntheticTestTeacher(p)) pendingEmailVerifications.delete(emailKey);
  }

  const timetable = store.keys['ota_timetable_v2'];
  let clearedSlots = 0;
  if (timetable && typeof timetable === 'object') {
    for (const cId in timetable) {
      const days = timetable[cId];
      if (!days || typeof days !== 'object') continue;
      for (const d in days) {
        const periods = days[d];
        if (!periods || typeof periods !== 'object') continue;
        for (const p in periods) {
          const cell = periods[p];
          if (!cell) continue;
          if (cell.teacherId && removedIds.has(cell.teacherId)) {
            cell.teacherId = '';
            cell.teacherName = 'Unassigned';
            clearedSlots++;
          }
          if (Array.isArray(cell.teacherIds)) {
            cell.teacherIds = cell.teacherIds.filter((id: string) => !removedIds.has(id));
          }
        }
      }
    }
  }

  store.keys['ota_teachers_v3'] = kept;
  store.version = Date.now();
  await syncTeachersAndVaultToFirestore(kept);
  if (clearedSlots > 0 && timetable) {
    await syncOtaStoreDocToFirestore('ota_timetable_v2', timetable);
  }
  broadcastToClients('update', {
    version: store.version,
    changedKeys: {
      ota_teachers_v3: kept.map((t: any) => sanitizeTeacherRecord(t, false)),
      ...(clearedSlots > 0 && timetable ? { ota_timetable_v2: timetable } : {})
    }
  });
  return res.json({
    success: true,
    removedCount: removed.length,
    removedNames: removed.map((r: any) => r?.name || r?.username || r?.id),
    clearedSlots,
    message: removed.length > 0
      ? `Removed ${removed.length} fake/test teacher(s): ${removed.map((r: any) => r?.name).join(', ')}`
      : 'No fake/test teachers found in Firestore or memory.'
  });
});

app.post('/api/developer/scan-integrity', requireDeveloper, (_req, res) => {
  const teachers: any[] = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
  const classes: any[] = Array.isArray(store.keys['ota_classes']) ? store.keys['ota_classes'] : Object.values(store.keys['ota_classes'] || {});
  const timetable = store.keys['ota_timetable_v2'] || {};
  const validTeacherIds = new Set(teachers.map((t: any) => t?.id).filter(Boolean));

  const issues: { severity: 'HIGH' | 'MEDIUM' | 'LOW'; category: string; message: string }[] = [];
  const fakeTeachers = teachers.filter((t: any) => isSyntheticTestTeacher(t));
  if (fakeTeachers.length > 0) {
    issues.push({
      severity: 'HIGH',
      category: 'Fake Faculty',
      message: `${fakeTeachers.length} synthetic/test teacher account(s) found: ${fakeTeachers.map((t: any) => `${t.name} (@${t.username})`).join(', ')}`
    });
  }

  let orphanedSlots = 0;
  let teacherDoubleBookings = 0;
  let roomDoubleBookings = 0;
  let streamViolations = 0;

  for (let d = 0; d < 5; d++) {
    for (let p = 0; p < 8; p++) {
      const seenTeachers = new Map<string, string>();
      const seenRooms = new Map<string, string>();
      for (const cls of classes) {
        const cell = timetable?.[cls.id]?.[d]?.[p];
        if (!cell || !cell.subjectId || cell.subjectId === 'FREE' || cell.subjectId === 'WORSHIP') continue;

        if (cell.teacherId && cell.teacherId !== 'SYSTEM' && !validTeacherIds.has(cell.teacherId)) {
          orphanedSlots++;
        }
        if (cell.teacherId && cell.teacherId !== 'SYSTEM') {
          if (seenTeachers.has(cell.teacherId)) {
            teacherDoubleBookings++;
          } else {
            seenTeachers.set(cell.teacherId, cls.id);
          }
        }
        if (cell.roomId) {
          if (seenRooms.has(cell.roomId)) {
            roomDoubleBookings++;
          } else {
            seenRooms.set(cell.roomId, cls.id);
          }
        }
        if (/SS\d+A\d*/i.test(cls.id)) {
          const sId = String(cell.subjectId || '').toLowerCase();
          if (sId === 'eco_sci' || sId === 'yor_sci' || sId.endsWith('_bc')) {
            streamViolations++;
          }
        }
      }
    }
  }

  if (orphanedSlots > 0) issues.push({ severity: 'MEDIUM', category: 'Orphaned Teachers', message: `${orphanedSlots} timetable period(s) reference missing/deleted teachers.` });
  if (teacherDoubleBookings > 0) issues.push({ severity: 'HIGH', category: 'Teacher Clashes', message: `${teacherDoubleBookings} teacher double-booking conflict(s) detected.` });
  if (roomDoubleBookings > 0) issues.push({ severity: 'MEDIUM', category: 'Room Clashes', message: `${roomDoubleBookings} room double-booking conflict(s) detected.` });
  if (streamViolations > 0) issues.push({ severity: 'HIGH', category: 'Stream Violations', message: `${streamViolations} Commercial/BC subject slot(s) placed in Science ("A") classes.` });

  const pendingApprovals = teachers.filter((t: any) => t && t.isApproved === false && t.approvalStatus !== 'REJECTED').length;
  if (pendingApprovals > 0) {
    issues.push({ severity: 'LOW', category: 'Pending Approvals', message: `${pendingApprovals} teacher registration(s) awaiting Admin review.` });
  }

  return res.json({
    success: true,
    healthy: issues.filter(i => i.severity !== 'LOW').length === 0,
    summary: {
      teachers: teachers.length,
      classes: classes.length,
      orphanedSlots,
      teacherDoubleBookings,
      roomDoubleBookings,
      streamViolations,
      pendingApprovals
    },
    issues
  });
});

app.post('/api/developer/test-email', requireDeveloper, async (req, res) => {
  const { toEmail, reportTitle, subtitle, summaryBadge, kpis, sections, notes, portalUrl } = req.body || {};
  const targetEmail = String(toEmail || DEVELOPER_EMAIL).trim().toLowerCase();
  if (!targetEmail || !targetEmail.includes('@')) {
    return res.status(400).json({ success: false, error: 'Please enter a valid recipient email address.' });
  }
  const result = Array.isArray(sections) && sections.length > 0
    ? await sendDeveloperReportEmail({
        toEmail: targetEmail,
        title: String(reportTitle || 'Pentric Developer Diagnostic Report'),
        subtitle: typeof subtitle === 'string' ? subtitle : undefined,
        summaryBadge: typeof summaryBadge === 'string' ? summaryBadge : undefined,
        kpis: Array.isArray(kpis) ? kpis : undefined,
        sections,
        notes: Array.isArray(notes) ? notes : undefined,
        portalUrl: typeof portalUrl === 'string' ? portalUrl : undefined,
      })
    : await sendEmailMessage({
        to: targetEmail,
        subject: 'Pentric Developer Console — Email Delivery Test',
        text: `Email delivery diagnostic succeeded at ${new Date().toISOString()} for Developer Account (${DEVELOPER_EMAIL}).`,
        html: `<div style="font-family:sans-serif;padding:20px;background:#f8fafc;border-radius:12px;text-align:left;"><h2 style="color:#0f172a;margin:0 0 8px 0;">Email Delivery Test</h2><p style="color:#475569;margin:0;">Your Pentric server successfully dispatched this developer diagnostic email at <strong>${new Date().toISOString()}</strong>.</p></div>`
      });
  return res.json({
    success: result.success,
    toEmail: targetEmail,
    transport: result.transport || null,
    sender: result.sender || null,
    error: result.error || null
  });
});

app.post('/api/developer/delete-pending-verification', requireDeveloper, async (req, res) => {
  const { email } = req.body || {};
  const clean = String(email || '').trim().toLowerCase();
  pendingEmailVerifications.delete(clean);
  const remaining = Array.from(pendingEmailVerifications.values());
  await syncOtaStoreDocToFirestore('ota_pending_verifications_v1', remaining);
  return res.json({ success: true, remainingCount: remaining.length });
});

app.get('/api/developer/store-keys', requireDeveloper, (_req, res) => {
  const sanitized = getSanitizedKeys('ADMIN');
  const keys = Object.entries(sanitized).map(([key, value]) => {
    const raw = JSON.stringify(value ?? null);
    const count = Array.isArray(value)
      ? value.length
      : value && typeof value === 'object'
        ? Object.keys(value).length
        : 1;
    return {
      key,
      type: Array.isArray(value) ? 'array' : typeof value,
      count,
      bytes: Buffer.byteLength(raw, 'utf8'),
      preview: raw.length > 3500 ? raw.slice(0, 3500) + '...' : raw
    };
  });
  return res.json({ success: true, keys });
});

// Full Live Firebase Firestore Explorer & Editor Endpoints
const FIREBASE_ALLOWED_COLLECTIONS = ['ota_app_store', 'schools', 'ota_sync_diagnostics'] as const;
type FirebaseCollectionName = typeof FIREBASE_ALLOWED_COLLECTIONS[number];

const FIREBASE_EXPLORER_CACHE_TTL_MS = 30_000;
const firebaseExplorerCache = new Map<string, { expiresAt: number; payload: any }>();

function clearFirebaseExplorerCache(): void {
  firebaseExplorerCache.clear();
}

app.get('/api/developer/firebase/explorer', requireDeveloper, async (req, res) => {
  const targetCol = req.query.collection as string | undefined;
  const includeData = req.query.includeData === '1';
  const forceRefresh = req.query.refresh === '1';
  const collectionsToFetch: FirebaseCollectionName[] = targetCol && (FIREBASE_ALLOWED_COLLECTIONS as readonly string[]).includes(targetCol)
    ? [targetCol as FirebaseCollectionName]
    : [...FIREBASE_ALLOWED_COLLECTIONS];
  const cacheKey = `${targetCol || 'ALL'}::${includeData ? '1' : '0'}`;

  if (!forceRefresh) {
    const cached = firebaseExplorerCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json(cached.payload);
    }
  }

  if (getFirestoreHealthState().quotaExceeded) {
    return res.status(503).json({
      success: false,
      quotaExceeded: true,
      error: getDbUnavailableMessage(true),
    });
  }

  const documents: {
    collection: FirebaseCollectionName;
    id: string;
    updatedAt: number | null;
    bytes: number;
    itemCount: number;
    data?: any;
  }[] = [];

  const collectionStats: Record<string, { count: number; totalBytes: number }> = {};

  try {
    const results = await Promise.all(
      collectionsToFetch.map(async (colName) => {
        let rows: { id: string; rawData: any }[] = [];
        try {
          // Reuse live in-memory mirror for ota_app_store when hydrated to avoid full-collection Firestore reads
          if (colName === 'ota_app_store' && storeHydrationState === 'hydrated' && !forceRefresh) {
            rows = Object.keys(store.keys)
              .filter((k) => k !== 'app_state' && !k.startsWith('ota_backup_chunk_'))
              .map((k) => ({ id: k, rawData: { payload: store.keys[k], updatedAt: store.version } }));
            return { colName, rows, error: null as any };
          }
          if (hasAdminCredentials && adminDb) {
            const snap = await adminDb.collection(colName).get();
            rows = snap.docs.map(d => ({ id: d.id, rawData: d.data() }));
          } else {
            return { colName, rows: [], error: new Error('Firebase Admin SDK credentials unavailable') };
          }
          return { colName, rows, error: null as any };
        } catch (colErr: any) {
          markFirestoreError(colErr);
          return { colName, rows: [], error: colErr };
        }
      })
    );

    for (const r of results) {
      if (r.error) {
        const isQuota = isFirestoreQuotaError(r.error);
        console.error(`[Firebase Explorer] Failed reading ${r.colName}:`, r.error?.message || r.error);
        return res.status(isQuota ? 503 : 500).json({
          success: false,
          quotaExceeded: isQuota,
          error: isQuota
            ? getDbUnavailableMessage(true)
            : JSON.stringify({
                operationType: 'list',
                path: r.colName,
                error: r.error?.message || String(r.error)
              })
        });
      }

      let totalBytes = 0;
      for (const { id, rawData } of r.rows) {
        const displayData = r.colName === 'ota_app_store' && rawData && 'payload' in rawData
          ? rawData.payload
          : rawData;
        const jsonStr = JSON.stringify(displayData ?? null);
        const bytes = Buffer.byteLength(jsonStr, 'utf8');
        totalBytes += bytes;
        const itemCount = Array.isArray(displayData)
          ? displayData.length
          : displayData && typeof displayData === 'object'
            ? Object.keys(displayData).length
            : 1;
        const updatedAt = typeof rawData?.updatedAt === 'number'
          ? rawData.updatedAt
          : typeof rawData?.timestamp === 'number'
            ? rawData.timestamp
            : null;

        documents.push({
          collection: r.colName,
          id,
          updatedAt,
          bytes,
          itemCount,
          ...(includeData ? { data: displayData ?? null } : {})
        });
      }

      collectionStats[r.colName] = { count: r.rows.length, totalBytes };
    }

    documents.sort((a, b) => {
      if (a.collection !== b.collection) return a.collection.localeCompare(b.collection);
      return a.id.localeCompare(b.id);
    });

    const responsePayload = {
      success: true,
      projectId: firebaseConfigJson.projectId || 'ota-smart-timetable',
      databaseId: firebaseConfigJson.firestoreDatabaseId || 'ai-studio-otasmarttimetabl-5b72f609-12f9-471e-8ea2-d4f3daede4d4',
      collections: FIREBASE_ALLOWED_COLLECTIONS,
      collectionStats,
      documents
    };
    firebaseExplorerCache.set(cacheKey, {
      expiresAt: Date.now() + FIREBASE_EXPLORER_CACHE_TTL_MS,
      payload: responsePayload,
    });
    return res.json(responsePayload);
  } catch (err: any) {
    markFirestoreError(err);
    return res.status(500).json({ success: false, error: err?.message || 'Failed to read Firebase Firestore' });
  }
});

app.get('/api/developer/firebase/doc', requireDeveloper, async (req, res) => {

  const colName = String(req.query.collectionName || '').trim() as FirebaseCollectionName;
  const cleanId = String(req.query.docId || '').trim();
  if (!(FIREBASE_ALLOWED_COLLECTIONS as readonly string[]).includes(colName)) {
    return res.status(400).json({ success: false, error: 'Invalid collection.' });
  }
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    return res.status(400).json({ success: false, error: 'Invalid document ID.' });
  }
  if (getFirestoreHealthState().quotaExceeded && !(colName === 'ota_app_store' && store.keys[cleanId] !== undefined)) {
    return res.status(503).json({
      success: false,
      quotaExceeded: true,
      error: getDbUnavailableMessage(true),
    });
  }

  try {
    let rawData: any = null;
    let exists = false;
    if (colName === 'ota_app_store' && storeHydrationState === 'hydrated' && store.keys[cleanId] !== undefined && req.query.refresh !== '1') {
      exists = true;
      rawData = { payload: store.keys[cleanId], updatedAt: store.version };
    } else if (hasAdminCredentials && adminDb) {
      const snap = await adminDb.collection(colName).doc(cleanId).get();
      exists = snap.exists;
      if (exists) rawData = snap.data();
    } else {
      return res.status(503).json({ success: false, error: 'Firebase Admin SDK credentials unavailable.' });
    }
    if (!exists) {
      return res.status(404).json({ success: false, error: `Document ${colName}/${cleanId} not found in Firestore.` });
    }

    const displayData = colName === 'ota_app_store' && rawData && 'payload' in rawData
      ? rawData.payload
      : rawData;
    const jsonStr = JSON.stringify(displayData ?? null);
    const bytes = Buffer.byteLength(jsonStr, 'utf8');
    const itemCount = Array.isArray(displayData)
      ? displayData.length
      : displayData && typeof displayData === 'object'
        ? Object.keys(displayData).length
        : 1;
    const updatedAt = typeof rawData?.updatedAt === 'number'
      ? rawData.updatedAt
      : typeof rawData?.timestamp === 'number'
        ? rawData.timestamp
        : null;

    return res.json({
      success: true,
      document: {
        collection: colName,
        id: cleanId,
        updatedAt,
        bytes,
        itemCount,
        data: displayData ?? null
      }
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: JSON.stringify({
        operationType: 'get',
        path: `${colName}/${cleanId}`,
        error: err?.message || String(err)
      })
    });
  }
});

app.post('/api/developer/firebase/set-doc', requireDeveloper, async (req, res) => {
  const { collectionName, docId, data } = req.body || {};
  if (!(FIREBASE_ALLOWED_COLLECTIONS as readonly string[]).includes(collectionName)) {
    return res.status(400).json({ success: false, error: 'Invalid collection. Allowed: ota_app_store, schools, ota_sync_diagnostics.' });
  }
  const cleanId = String(docId || '').trim();
  if (!cleanId || cleanId.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    return res.status(400).json({ success: false, error: 'Document ID must use only letters, numbers, underscores, or hyphens (1–128 chars).' });
  }
  if (collectionName === 'ota_app_store' && cleanId.length < 3) {
    return res.status(400).json({ success: false, error: 'ota_app_store document IDs must be at least 3 characters (per firestore.rules).' });
  }

  let parsedData: any;
  try {
    parsedData = typeof data === 'string' ? JSON.parse(data) : data;
  } catch (parseErr: any) {
    return res.status(400).json({ success: false, error: `Invalid JSON: ${parseErr?.message}` });
  }

  try {
    const now = Date.now();
    if (collectionName === 'ota_app_store') {
      if (cleanId === 'ota_developer_auth_v1') {
        return res.status(403).json({ success: false, error: 'The default developer admin record is protected and cannot be overwritten here.' });
      }
      const payload = parsedData && typeof parsedData === 'object' && 'payload' in parsedData && 'updatedAt' in parsedData && Object.keys(parsedData).length <= 2
        ? parsedData.payload
        : parsedData;
      const docToWrite = { payload: JSON.parse(JSON.stringify(payload ?? null)), updatedAt: now };

      const ok = await syncOtaStoreDocToFirestore(cleanId, docToWrite.payload);
      if (!ok) {
        return res.status(500).json({ success: false, error: 'Failed writing document to Firebase Firestore.' });
      }

      if (cleanId !== 'app_state' && cleanId !== 'ota_server_vault_v1') {
        if (cleanId === 'ota_pending_verifications_v1') {
          pendingEmailVerifications.clear();
          if (Array.isArray(docToWrite.payload)) {
            docToWrite.payload.forEach((item: any) => {
              if (item && item.email) pendingEmailVerifications.set(String(item.email).toLowerCase(), item);
            });
          }
        } else {
          store.keys[cleanId] = docToWrite.payload;
          if (cleanId === 'ota_teachers_v3' || cleanId === 'ota_admins') {
            populateServerVaultFromMemory();
          }
        }
        store.version = now;
        broadcastToClients('update', {
          version: store.version,
          key: cleanId,
          changedKeys: { [cleanId]: getSanitizedKeys('ADMIN')[cleanId] ?? docToWrite.payload }
        });
      } else if (cleanId === 'ota_server_vault_v1' && docToWrite.payload?.encrypted) {
        const dec = decryptVault(docToWrite.payload);
        if (dec && typeof dec === 'object') Object.assign(serverVault, dec);
      }

      clearFirebaseExplorerCache();
      return res.json({
        success: true,
        collection: collectionName,
        docId: cleanId,
        updatedAt: now,
        message: `Saved ${collectionName}/${cleanId} to Cloud Firestore.`
      });
    }

    if (collectionName === 'schools') {
      if (!parsedData || typeof parsedData !== 'object') {
        return res.status(400).json({ success: false, error: 'School document must be a JSON object.' });
      }
      const schoolDoc = {
        ...parsedData,
        id: cleanId,
        name: String(parsedData.name || cleanId).slice(0, 120),
        code: String(parsedData.code || cleanId.slice(0, 6).toUpperCase()).slice(0, 10),
        createdAt: typeof parsedData.createdAt === 'number' ? parsedData.createdAt : now,
        updatedAt: now
      };
      if (schoolDoc.name.length < 3 || schoolDoc.code.length < 2) {
        return res.status(400).json({ success: false, error: 'School requires name (>=3 chars) and code (>=2 chars).' });
      }
      const ok = await syncSchoolDocToFirestore(schoolDoc);
      if (!ok) {
        return res.status(500).json({ success: false, error: 'Failed writing school document to Firebase Firestore.' });
      }
      const currentSchools = Array.isArray(store.keys['ota_schools_v1']) ? [...store.keys['ota_schools_v1']] : [];
      const sIdx = currentSchools.findIndex((s: any) => s && s.id === cleanId);
      if (sIdx >= 0) currentSchools[sIdx] = schoolDoc;
      else currentSchools.push(schoolDoc);
      store.keys['ota_schools_v1'] = currentSchools;
      await syncOtaStoreDocToFirestore('ota_schools_v1', currentSchools);
      store.version = now;
      broadcastToClients('update', { version: store.version, key: 'ota_schools_v1', changedKeys: { ota_schools_v1: currentSchools } });
      clearFirebaseExplorerCache();
      return res.json({ success: true, collection: collectionName, docId: cleanId, updatedAt: now, message: `Saved schools/${cleanId} to Cloud Firestore.` });
    }

    // ota_sync_diagnostics
    if (!parsedData || typeof parsedData !== 'object') {
      return res.status(400).json({ success: false, error: 'Diagnostic document must be a JSON object.' });
    }
    const diagDoc = {
      ...parsedData,
      deviceId: String(parsedData.deviceId || cleanId).slice(0, 128),
      timestamp: typeof parsedData.timestamp === 'number' ? parsedData.timestamp : now
    };
    if (hasAdminCredentials && adminDb) {
      await adminDb.collection('ota_sync_diagnostics').doc(cleanId).set(diagDoc);
    } else {
      return res.status(503).json({ success: false, error: 'Firebase Admin SDK credentials unavailable.' });
    }
    clearFirebaseExplorerCache();
    return res.json({ success: true, collection: collectionName, docId: cleanId, updatedAt: now, message: `Saved ota_sync_diagnostics/${cleanId} to Cloud Firestore.` });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: JSON.stringify({
        operationType: 'write',
        path: `${collectionName}/${cleanId}`,
        error: err?.message || String(err)
      })
    });
  }
});

app.post('/api/developer/firebase/delete-doc', requireDeveloper, async (req, res) => {
  const { collectionName, docId } = req.body || {};
  if (!(FIREBASE_ALLOWED_COLLECTIONS as readonly string[]).includes(collectionName)) {
    return res.status(400).json({ success: false, error: 'Invalid collection.' });
  }
  const cleanId = String(docId || '').trim();
  if (!cleanId || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) {
    return res.status(400).json({ success: false, error: 'Invalid document ID.' });
  }

  try {
    if (collectionName === 'ota_app_store') {
      if (cleanId === 'ota_developer_auth_v1') {
        return res.status(403).json({ success: false, error: 'The default developer admin record is protected and cannot be deleted.' });
      }
      const ok = await deleteOtaStoreDocFromFirestore(cleanId);
      if (!ok) return res.status(500).json({ success: false, error: 'Failed deleting Firestore document.' });
      if (cleanId === 'ota_pending_verifications_v1') {
        pendingEmailVerifications.clear();
      } else {
        delete store.keys[cleanId];
      }
      store.version = Date.now();
      broadcastToClients('update', { version: store.version, key: cleanId, changedKeys: { [cleanId]: null } });
    } else if (collectionName === 'schools') {
      const ok = await deleteSchoolDocFromFirestore(cleanId);
      if (!ok) return res.status(500).json({ success: false, error: 'Failed deleting school document.' });
      if (Array.isArray(store.keys['ota_schools_v1'])) {
        store.keys['ota_schools_v1'] = store.keys['ota_schools_v1'].filter((s: any) => s && s.id !== cleanId);
        await syncOtaStoreDocToFirestore('ota_schools_v1', store.keys['ota_schools_v1']);
        store.version = Date.now();
        broadcastToClients('update', { version: store.version, key: 'ota_schools_v1', changedKeys: { ota_schools_v1: store.keys['ota_schools_v1'] } });
      }
    } else {
      if (hasAdminCredentials && adminDb) {
        await adminDb.collection('ota_sync_diagnostics').doc(cleanId).delete();
      } else {
        return res.status(503).json({ success: false, error: 'Firebase Admin SDK credentials unavailable.' });
      }
    }
    clearFirebaseExplorerCache();
    return res.json({ success: true, message: `Deleted ${collectionName}/${cleanId} from Cloud Firestore.` });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: JSON.stringify({
        operationType: 'delete',
        path: `${collectionName}/${cleanId}`,
        error: err?.message || String(err)
      })
    });
  }
});

app.get('/api/developer/telemetry', requireDeveloper, (_req, res) => {

  const memory = process.memoryUsage();
  const uptimeSeconds = process.uptime();
  const classCount = Array.isArray(store.keys['ota_classes']) ? store.keys['ota_classes'].length : Object.keys(store.keys['ota_classes'] || {}).length;
  const teachersArr: any[] = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
  const teacherCount = teachersArr.length;
  const pendingApprovals = teachersArr.filter((t: any) => t && t.isApproved === false && t.approvalStatus !== 'REJECTED').length;
  const subjectCount = Array.isArray(store.keys['ota_subjects_v2']) ? store.keys['ota_subjects_v2'].length : Object.keys(store.keys['ota_subjects_v2'] || {}).length;
  const timetableClasses = Object.keys(store.keys['ota_timetable_v2'] || {}).filter(k => k !== '_revisionId').length;
  const requestCount = Array.isArray(store.keys['ota_requests_v2']) ? store.keys['ota_requests_v2'].length : 0;

  res.json({
    status: 'ONLINE',
    uptimeSeconds,
    memory,
    storeVersion: store.version,
    classCount,
    teacherCount,
    pendingApprovals,
    pendingVerifications: pendingEmailVerifications.size,
    subjectCount,
    timetableClasses,
    requestCount,
    sseClients: sseClients.length,
    emailConfigured: {
      resend: Boolean((process.env.RESEND_API_KEY || '').trim()),
      brevo: Boolean((process.env.BREVO_API_KEY || '').trim() && (process.env.BREVO_FROM || process.env.EMAIL_FROM || process.env.SMTP_USER || '').trim()),
      webhook: Boolean((process.env.EMAIL_WEBHOOK_URL || '').trim()),
      smtp: Boolean((process.env.SMTP_USER || '').trim() && (process.env.SMTP_PASS || '').trim())
    },
    projectId: 'ota-smart-timetable',
    databaseId: 'ai-studio-otasmarttimetabl-5b72f609-12f9-471e-8ea2-d4f3daede4d4'
  });
});

// --- PERMANENT DATA PRESERVATION, VERSIONING, BACKUP & INTEGRITY SUBSYSTEM ---

const backupChunkMemoryCache = new Map<string, BackupChunkDoc[]>();
let preservationChain: Promise<any> = Promise.resolve();

function enqueuePreservationOp<R>(fn: () => Promise<R>): Promise<R> {
  const next = preservationChain.then(fn, fn);
  preservationChain = next.then(() => undefined, () => undefined);
  return next;
}

function getStoredReleases(): ReleaseRecord[] {
  const raw = store.keys['ota_releases_v1'];
  return Array.isArray(raw) ? raw.filter((r: any) => r && r.id && r.version) : [];
}

function ensureReleasesSeeded(): boolean {
  const current = getStoredReleases();
  const byId = new Map(current.map((r) => [r.id, r]));
  let added = false;
  for (const rel of DEFAULT_RELEASE_MANIFEST) {
    if (!byId.has(rel.id)) {
      current.push(deepClone(rel));
      added = true;
    }
  }
  if (added || !Array.isArray(store.keys['ota_releases_v1'])) {
    store.keys['ota_releases_v1'] = sortReleasesDescending(current);
    return true;
  }
  return false;
}

function getBackupIndex(): BackupMetadata[] {
  const raw = store.keys['ota_backup_index_v1'];
  return Array.isArray(raw) ? raw.filter((b: any) => b && b.backupId) : [];
}

function getRecoveryLogs(): RecoveryLogEntry[] {
  const raw = store.keys['ota_recovery_logs_v1'];
  return Array.isArray(raw) ? raw : [];
}

async function appendRecoveryLog(entry: RecoveryLogEntry): Promise<void> {
  const next = [entry, ...getRecoveryLogs()].slice(0, 100);
  store.keys['ota_recovery_logs_v1'] = next;
  await syncOtaStoreDocToFirestore('ota_recovery_logs_v1', next).catch((err) => {
    recordSyncError('sync_recovery_logs', err);
  });
}

async function deleteBackupArtifacts(bkp: BackupMetadata): Promise<void> {
  backupChunkMemoryCache.delete(bkp.backupId);
  if (hasAdminCredentials && adminDb) {
    try {
      const colRef = adminDb.collection('ota_backups').doc(bkp.backupId).collection('chunks');
      const snap = await colRef.get();
      await Promise.all(snap.docs.map((d) => d.ref.delete().catch(() => {})));
      await adminDb.collection('ota_backups').doc(bkp.backupId).delete().catch(() => {});
    } catch {}
  }
  const chunkCount = Math.max(1, Number(bkp.chunkCount || 1));
  for (let i = 0; i < chunkCount; i++) {
    await deleteOtaStoreDocFromFirestore(`ota_backup_chunk_${bkp.backupId}_${i}`).catch(() => {});
  }
}

async function persistBackupChunks(metadata: BackupMetadata, chunks: BackupChunkDoc[]): Promise<void> {
  backupChunkMemoryCache.set(metadata.backupId, chunks);

  let wroteAdminSubcollection = false;
  if (hasAdminCredentials && adminDb) {
    try {
      await adminDb.collection('ota_backups').doc(metadata.backupId).set(deepClone(metadata));
      await Promise.all(
        chunks.map((c) =>
          adminDb
            .collection('ota_backups')
            .doc(metadata.backupId)
            .collection('chunks')
            .doc(String(c.chunkIndex))
            .set(deepClone(c))
        )
      );
      wroteAdminSubcollection = true;
    } catch (err) {
      markFirestoreError(err);
      recordSyncError(`admin_backup_write_${metadata.backupId}`, err);
    }
  }

  // Only mirror chunks into ota_app_store if ota_backups write failed (prevents ota_app_store onSnapshot from re-reading & discarding backup chunks on every boot)
  if (!wroteAdminSubcollection) {
    await Promise.all(
      chunks.map((c) =>
        syncOtaStoreDocToFirestore(`ota_backup_chunk_${metadata.backupId}_${c.chunkIndex}`, c).catch((err) => {
          recordSyncError(`backup_chunk_write_${metadata.backupId}_${c.chunkIndex}`, err);
          return false;
        })
      )
    );
  }
}

async function loadBackupChunks(metadata: BackupMetadata): Promise<BackupChunkDoc[]> {
  const cached = backupChunkMemoryCache.get(metadata.backupId);
  if (cached && cached.length === metadata.chunkCount) {
    return cached;
  }

  if (getFirestoreHealthState().quotaExceeded) {
    return [];
  }

  if (hasAdminCredentials && adminDb) {
    try {
      const snap = await adminDb.collection('ota_backups').doc(metadata.backupId).collection('chunks').get();
      if (!snap.empty) {
        const docs = snap.docs
          .map((d) => d.data() as BackupChunkDoc)
          .sort((a, b) => a.chunkIndex - b.chunkIndex);
        if (docs.length === metadata.chunkCount) {
          backupChunkMemoryCache.set(metadata.backupId, docs);
          return docs;
        }
      }
    } catch (err) {
      markFirestoreError(err);
      recordSyncError(`admin_backup_read_${metadata.backupId}`, err);
    }
  }

  if (getFirestoreHealthState().quotaExceeded) {
    return [];
  }

  const loaded: BackupChunkDoc[] = [];
  for (let i = 0; i < metadata.chunkCount; i++) {
    const chunkDoc = await getOtaStoreDocFromFirestore(`ota_backup_chunk_${metadata.backupId}_${i}`);
    if (chunkDoc && typeof chunkDoc === 'object' && typeof chunkDoc.data === 'string') {
      loaded.push(chunkDoc as BackupChunkDoc);
    }
  }
  if (loaded.length === metadata.chunkCount) {
    backupChunkMemoryCache.set(metadata.backupId, loaded);
  }
  return loaded;
}

async function createAndPersistBackup(params: {
  createdBy: string;
  reason: BackupMetadata['reason'];
  releaseId?: string;
  note?: string;
}): Promise<BackupMetadata | null> {
  return enqueuePreservationOp(async () => {
    const pkg = createVerifiedBackupPackage({
      keys: store.keys,
      vault: serverVault,
      encryptionKey: CREDENTIAL_VAULT_KEY,
      createdBy: params.createdBy,
      reason: params.reason,
      appVersion: store.keys['ota_schema_state_v1']?.appVersion || CURRENT_APP_VERSION,
      schemaState: store.keys['ota_schema_state_v1'],
      releaseId: params.releaseId,
      note: params.note,
    });

    await persistBackupChunks(pkg.metadata, pkg.chunks);

    const existing = getBackupIndex();
    const combined = [pkg.metadata, ...existing].sort((a, b) => b.createdAt - a.createdAt);
    const kept = combined.slice(0, DEFAULT_BACKUP_RETENTION_LIMIT);
    const pruned = combined.slice(DEFAULT_BACKUP_RETENTION_LIMIT);

    store.keys['ota_backup_index_v1'] = kept;
    if (store.keys['ota_schema_state_v1'] && typeof store.keys['ota_schema_state_v1'] === 'object') {
      store.keys['ota_schema_state_v1'].lastBackupId = pkg.metadata.backupId;
      await syncOtaStoreDocToFirestore('ota_schema_state_v1', store.keys['ota_schema_state_v1']).catch(() => {});
    }
    await syncOtaStoreDocToFirestore('ota_backup_index_v1', kept).catch((err) => {
      recordSyncError('sync_backup_index', err);
    });

    for (const oldBkp of pruned) {
      await deleteBackupArtifacts(oldBkp).catch(() => {});
    }

    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: 'CREATE_BACKUP',
        actor: params.createdBy,
        backupId: pkg.metadata.backupId,
        targetVersion: pkg.metadata.appVersion,
        details: `Created & verified AES-256-GCM encrypted backup (${pkg.metadata.reason}, ${pkg.metadata.chunkCount} chunk(s), ${pkg.metadata.totalBytes} bytes).`,
        status: pkg.metadata.verified ? 'SUCCESS' : 'FAILED',
      })
    );

    return pkg.metadata;
  });
}

async function restoreFromStoredBackup(
  backupId: string,
  actor: string
): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  errors?: string[];
  restoredBackupId?: string;
  preRestoreBackupId?: string;
}> {
  const index = getBackupIndex();
  const targetMeta = index.find((b) => b.backupId === backupId);
  if (!targetMeta) {
    return { success: false, statusCode: 404, error: `Backup ${backupId} not found.` };
  }

  const chunks = await loadBackupChunks(targetMeta);
  const verified = verifyAndDecodeBackupPackage(targetMeta, chunks, CREDENTIAL_VAULT_KEY);
  if (!verified.valid || !verified.snapshot) {
    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: 'VERIFY_BACKUP',
        actor,
        backupId,
        details: `Restore aborted: verification failed (${verified.errors.join('; ')})`,
        status: 'FAILED',
      })
    );
    return {
      success: false,
      statusCode: 400,
      error: verified.errors[0] || 'Backup integrity verification failed; restore aborted safely.',
      errors: verified.errors,
    };
  }

  const payloadValidation = validateRestorePayload(verified.snapshot.keys);
  if (!payloadValidation.valid) {
    return {
      success: false,
      statusCode: 400,
      error: payloadValidation.errors[0] || 'Backup payload validation failed.',
      errors: payloadValidation.errors,
    };
  }

  // Always create a verified PRE_RESTORE checkpoint before overwriting current runtime state
  const preRestoreBkp = await createAndPersistBackup({
    createdBy: actor,
    reason: 'PRE_RESTORE',
    note: `Automatic pre-restore checkpoint before restoring ${backupId}`,
  });

  return enqueuePreservationOp(async () => {
    const snap = verified.snapshot!;
    const preservedBackupIndex = getBackupIndex();
    const preservedRecoveryLogs = getRecoveryLogs();
    const preservedAcks = store.keys['ota_release_acks_v1'];

    // Reset live store keys cleanly using snapshot while preserving operational audit/backup logs
    const nextKeys: Record<string, any> = deepClone(snap.keys);
    nextKeys['ota_backup_index_v1'] = preservedBackupIndex;
    nextKeys['ota_recovery_logs_v1'] = preservedRecoveryLogs;
    if (nextKeys['ota_release_acks_v1'] === undefined && preservedAcks !== undefined) {
      nextKeys['ota_release_acks_v1'] = preservedAcks;
    }

    if (snap.vaultSnapshot && typeof snap.vaultSnapshot === 'object') {
      for (const k of Object.keys(serverVault)) {
        delete serverVault[k];
      }
      Object.assign(serverVault, deepClone(snap.vaultSnapshot));
    }

    store.keys = nextKeys;
    ensureReleasesSeeded();
    runPasswordMigration();
    populateServerVaultFromMemory();
    store.version = Date.now();

    // Persist restored store safely to Firestore
    const sanitized = getSanitizedKeys('ADMIN');
    await Promise.all([
      ...Object.entries(sanitized).map(([k, v]) =>
        k === 'ota_teachers_v3'
          ? syncTeachersAndVaultToFirestore(v)
          : syncOtaStoreDocToFirestore(k, v)
      ),
      syncOtaStoreDocToFirestore('ota_releases_v1', store.keys['ota_releases_v1']),
      syncOtaStoreDocToFirestore('ota_schema_state_v1', store.keys['ota_schema_state_v1'] || createInitialSchemaState()),
      syncOtaStoreDocToFirestore('ota_migration_history_v1', store.keys['ota_migration_history_v1'] || []),
      syncOtaStoreDocToFirestore('ota_server_vault_v1', encryptVault(serverVault)),
      ...(Array.isArray(store.keys['ota_schools_v1'])
        ? store.keys['ota_schools_v1'].map((s: any) => syncSchoolDocToFirestore(s))
        : []),
    ]);

    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: 'RESTORE_BACKUP',
        actor,
        backupId,
        preActionBackupId: preRestoreBkp?.backupId,
        targetVersion: snap.appVersion,
        details: `Verified and restored backup ${backupId} (created ${new Date(snap.createdAt).toISOString()}). Pre-restore checkpoint: ${preRestoreBkp?.backupId || 'none'}.`,
        status: 'SUCCESS',
      })
    );

    broadcastToClients('reset', { version: store.version, keys: getSanitizedKeys('ADMIN') });
    return {
      success: true,
      restoredBackupId: backupId,
      preRestoreBackupId: preRestoreBkp?.backupId,
    };
  });
}

async function runStartupPreservationAndMigrations(firestoreHydrated: boolean): Promise<void> {
  const hadSchemaState = Boolean(store.keys['ota_schema_state_v1']);
  const releasesAdded = ensureReleasesSeeded();

  const existingSchema = store.keys['ota_schema_state_v1'];
  const applied = new Set(Array.isArray(existingSchema?.appliedMigrations) ? existingSchema.appliedMigrations : []);
  const hasPending = MIGRATION_REGISTRY.some((m) => !applied.has(m.migrationId));

  let preMigBackup: BackupMetadata | null = null;
  if (hasPending && firestoreHydrated) {
    preMigBackup = await createAndPersistBackup({
      createdBy: 'System Startup',
      reason: 'PRE_MIGRATION',
      note: 'Automatic pre-migration checkpoint prior to startup schema upgrade',
    }).catch(() => null);
  }

  const migResult = runSequentialMigrations({
    keys: store.keys,
    actor: 'System Startup',
    createPreMigrationBackup: () => preMigBackup || undefined,
  });

  ensureReleasesSeeded();

  if (firestoreHydrated && (migResult.executedEntries.length > 0 || !hadSchemaState || releasesAdded)) {
    await Promise.all([
      syncOtaStoreDocToFirestore('ota_schema_state_v1', store.keys['ota_schema_state_v1']),
      syncOtaStoreDocToFirestore('ota_migration_history_v1', store.keys['ota_migration_history_v1'] || []),
      syncOtaStoreDocToFirestore('ota_releases_v1', store.keys['ota_releases_v1'] || DEFAULT_RELEASE_MANIFEST),
      syncOtaStoreDocToFirestore('ota_release_acks_v1', store.keys['ota_release_acks_v1'] || []),
      syncOtaStoreDocToFirestore('ota_settings_v3', store.keys['ota_settings_v3']),
      syncOtaStoreDocToFirestore('ota_jamb_config_v1', store.keys['ota_jamb_config_v1'] || DEFAULT_JAMB_CONFIG),
      syncOtaStoreDocToFirestore('ota_jamb_subjects_v1', store.keys['ota_jamb_subjects_v1'] || []),
      syncOtaStoreDocToFirestore('ota_jamb_assignments_v1', store.keys['ota_jamb_assignments_v1'] || []),
    ]).catch((err) => recordSyncError('startup_preservation_sync', err));
  }

  const initialReport = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups: getBackupIndex(),
    recentSyncErrors: syncErrorsRing,
    checkedBy: 'System Startup',
  });
  store.keys['ota_integrity_reports_v1'] = [initialReport];
}

// --- PUBLIC & AUTHENTICATED RELEASE / WHAT'S NEW / HEALTH ENDPOINTS ---

app.get('/api/releases/history', (req, res) => {
  ensureReleasesSeeded();
  const isDev = verifyDeveloperAccess(req);
  const all = getStoredReleases();
  const releases = isDev ? sortReleasesDescending(all) : getPublishedReleases(all);
  const schemaState = store.keys['ota_schema_state_v1'] || createInitialSchemaState();

  return res.json({
    success: true,
    currentVersion: CURRENT_APP_VERSION,
    currentVersionName: CURRENT_VERSION_NAME,
    currentReleaseId: CURRENT_RELEASE_ID,
    buildNumber: CURRENT_BUILD_NUMBER,
    schemaVersion: schemaState.schemaVersion || CURRENT_SCHEMA_VERSION,
    migrationVersion: schemaState.migrationVersion || CURRENT_MIGRATION_VERSION,
    releases,
  });
});

app.get('/api/releases/compare', (req, res) => {
  ensureReleasesSeeded();
  const isDev = verifyDeveloperAccess(req);
  const pool = isDev ? sortReleasesDescending(getStoredReleases()) : getPublishedReleases(getStoredReleases());
  const fromId = String(req.query.fromId || '').trim();
  const toId = String(req.query.toId || '').trim();

  const fromRel = pool.find((r) => r.id === fromId || r.version === fromId);
  const toRel = pool.find((r) => r.id === toId || r.version === toId);
  if (!fromRel || !toRel) {
    return res.status(404).json({ success: false, error: 'Selected release(s) not found for comparison.' });
  }
  return res.json({
    success: true,
    comparison: compareReleases(fromRel, toRel, pool),
  });
});

app.get('/api/releases/whats-new', requireAuth, (req, res) => {
  ensureReleasesSeeded();
  const user = (req as any).user;
  const all = getStoredReleases();
  const acks: ReleaseAcknowledgement[] = Array.isArray(store.keys['ota_release_acks_v1'])
    ? store.keys['ota_release_acks_v1']
    : [];
  const pendingReleases = getPendingWhatsNewReleases(all, user.id, acks);
  const published = getPublishedReleases(all).filter((r) => !r.isHistoricalIncomplete);

  return res.json({
    success: true,
    currentVersion: CURRENT_APP_VERSION,
    currentVersionName: CURRENT_VERSION_NAME,
    currentReleaseId: CURRENT_RELEASE_ID,
    pendingReleases,
    latestPendingRelease: pendingReleases[0] || null,
    latestRelease: published[0] || null,
  });
});

app.post('/api/releases/acknowledge', requireAuth, async (req, res) => {
  ensureReleasesSeeded();
  const user = (req as any).user;
  const { releaseId, action } = req.body || {};
  const cleanId = String(releaseId || '').trim();
  if (!cleanId) {
    return res.status(400).json({ success: false, error: 'releaseId is required.' });
  }
  const targetRelease = getPublishedReleases(getStoredReleases()).find((r) => r.id === cleanId);
  if (!targetRelease) {
    return res.status(404).json({ success: false, error: 'Published release not found.' });
  }

  const ackAction: 'DISMISSED' | 'EXPLORED' = action === 'EXPLORED' ? 'EXPLORED' : 'DISMISSED';
  const existing: ReleaseAcknowledgement[] = Array.isArray(store.keys['ota_release_acks_v1'])
    ? [...store.keys['ota_release_acks_v1']]
    : [];
  const ackKey = `${cleanId}__${user.id}`;
  const filtered = existing.filter((a) => a && a.id !== ackKey);
  const entry: ReleaseAcknowledgement = {
    id: ackKey,
    releaseId: cleanId,
    version: targetRelease.version,
    userId: String(user.id),
    userRole: user.role === 'ADMIN' ? 'ADMIN' : 'TEACHER',
    acknowledgedAt: Date.now(),
    action: ackAction,
  };
  const nextAcks = [entry, ...filtered].slice(0, 2000);
  store.keys['ota_release_acks_v1'] = nextAcks;
  await syncOtaStoreDocToFirestore('ota_release_acks_v1', nextAcks).catch((err) => {
    recordSyncError('sync_release_acks', err);
  });

  return res.json({ success: true, acknowledgement: entry });
});

// Read-only System Health & Integrity Summary for Administrators
app.get('/api/system/health', requireAdmin, (_req, res) => {
  ensureReleasesSeeded();
  const backups = getBackupIndex();
  const report = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups,
    recentSyncErrors: syncErrorsRing,
    checkedBy: 'Admin Health Check',
  });
  const schemaState = store.keys['ota_schema_state_v1'] || createInitialSchemaState();
  const latestRelease = getPublishedReleases(getStoredReleases()).find((r) => !r.isHistoricalIncomplete) || null;

  return res.json({
    success: true,
    health: {
      status: report.status,
      checkedAt: report.checkedAt,
      appVersion: CURRENT_APP_VERSION,
      versionName: CURRENT_VERSION_NAME,
      buildNumber: CURRENT_BUILD_NUMBER,
      schemaVersion: schemaState.schemaVersion || CURRENT_SCHEMA_VERSION,
      migrationVersion: schemaState.migrationVersion || CURRENT_MIGRATION_VERSION,
      lastMigratedAt: schemaState.lastMigratedAt || null,
      lastBackupAt: report.lastBackupAt || null,
      lastBackupVerified: report.lastBackupVerified ?? false,
      verifiedBackupCount: backups.filter((b) => b.verified).length,
      recordCounts: report.recordCounts,
      timetableIntegrity: report.timetableIntegrity,
      issues: report.issues,
      latestRelease: latestRelease
        ? {
            id: latestRelease.id,
            version: latestRelease.version,
            versionName: latestRelease.versionName,
            releaseDate: latestRelease.releaseDate,
          }
        : null,
    },
  });
});

// --- DEVELOPER-ONLY RELEASE LIFECYCLE, BACKUP/RECOVERY, MIGRATION & INTEGRITY ENDPOINTS ---

app.get('/api/developer/releases', requireDeveloper, (_req, res) => {
  ensureReleasesSeeded();
  const releases = sortReleasesDescending(getStoredReleases());
  const acks: ReleaseAcknowledgement[] = Array.isArray(store.keys['ota_release_acks_v1'])
    ? store.keys['ota_release_acks_v1']
    : [];
  const ackStats: Record<string, { total: number; dismissed: number; explored: number }> = {};
  for (const ack of acks) {
    if (!ack || !ack.releaseId) continue;
    if (!ackStats[ack.releaseId]) {
      ackStats[ack.releaseId] = { total: 0, dismissed: 0, explored: 0 };
    }
    ackStats[ack.releaseId].total++;
    if (ack.action === 'EXPLORED') ackStats[ack.releaseId].explored++;
    else ackStats[ack.releaseId].dismissed++;
  }

  const backups = getBackupIndex();
  const latestVerifiedBackup = backups.filter((b) => b.verified).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  const latestIntegrity = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups,
    recentSyncErrors: syncErrorsRing,
    checkedBy: 'Developer Release Check',
  });

  const validations: Record<string, ReturnType<typeof validateReleaseReadiness>> = {};
  for (const rel of releases) {
    validations[rel.id] = validateReleaseReadiness(rel, releases, latestIntegrity, latestVerifiedBackup);
  }

  return res.json({
    success: true,
    currentVersion: CURRENT_APP_VERSION,
    currentVersionName: CURRENT_VERSION_NAME,
    currentReleaseId: CURRENT_RELEASE_ID,
    buildNumber: CURRENT_BUILD_NUMBER,
    schemaState: store.keys['ota_schema_state_v1'] || createInitialSchemaState(),
    releases,
    ackStats,
    validations,
  });
});

app.post('/api/developer/releases', requireDeveloper, async (req, res) => {
  ensureReleasesSeeded();
  const payload = req.body?.release || req.body || {};
  const id = String(payload.id || '').trim().toUpperCase();
  const version = String(payload.version || '').trim();
  const versionName = String(payload.versionName || '').trim();
  const buildNumber = Number(payload.buildNumber);
  const channel = payload.channel === 'Beta' || payload.channel === 'Hotfix' ? payload.channel : 'Stable';

  if (!id || !/^[A-Z0-9_-]{4,40}$/.test(id)) {
    return res.status(400).json({ success: false, error: 'Release ID must be 4–40 characters (letters, digits, dash, underscore).' });
  }
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    return res.status(400).json({ success: false, error: 'Semantic version must match MAJOR.MINOR.PATCH (e.g. 3.2.0).' });
  }
  if (versionName.length < 2) {
    return res.status(400).json({ success: false, error: 'Version name/codename is required.' });
  }
  if (!Number.isInteger(buildNumber) || buildNumber < 1) {
    return res.status(400).json({ success: false, error: 'Build number must be a positive integer.' });
  }

  const all = getStoredReleases();
  const existingIdx = all.findIndex((r) => r.id === id);
  const existing = existingIdx >= 0 ? all[existingIdx] : null;
  if (existing && (existing.isHistoricalIncomplete || existing.status === 'PUBLISHED')) {
    return res.status(400).json({
      success: false,
      error: 'Published or historical baseline releases are immutable. Create a new patch/minor release instead.',
    });
  }

  const cleanLines = (arr: any): string[] =>
    Array.isArray(arr) ? arr.map((s) => String(s || '').trim()).filter(Boolean) : [];
  const now = Date.now();
  const nextStatus = existing?.status && existing.status !== 'PUBLISHED' ? existing.status : 'DRAFT';

  const record: ReleaseRecord = {
    id,
    version,
    versionName,
    buildNumber,
    releaseDate: payload.releaseDate || existing?.releaseDate || null,
    channel,
    status: nextStatus,
    description: String(payload.description || '').trim(),
    newFeatures: cleanLines(payload.newFeatures),
    improvements: cleanLines(payload.improvements),
    bugFixes: cleanLines(payload.bugFixes),
    securityUpdates: cleanLines(payload.securityUpdates),
    performanceImprovements: cleanLines(payload.performanceImprovements),
    knownIssues: cleanLines(payload.knownIssues),
    whyNecessary: String(payload.whyNecessary || '').trim(),
    whatChangedSummary: String(payload.whatChangedSummary || '').trim(),
    whatRemainedUnchanged: cleanLines(payload.whatRemainedUnchanged).length > 0
      ? cleanLines(payload.whatRemainedUnchanged)
      : [
          'Existing school configuration, bell schedule, subjects, and classes remain unchanged',
          'Existing teacher accounts, published timetable, and drafts remain intact',
        ],
    userActionRequired: Boolean(payload.userActionRequired),
    existingDataAffected: Boolean(payload.existingDataAffected),
    dataImpactNote: String(
      payload.dataImpactNote || 'No existing data will be deleted or overwritten; pre-update verified backup runs automatically.'
    ).trim(),
    compatibility: {
      minClientVersion: String(payload.compatibility?.minClientVersion || '3.0.0'),
      minSchemaVersion: Number(payload.compatibility?.minSchemaVersion || 1),
      targetSchemaVersion: Number(payload.compatibility?.targetSchemaVersion || CURRENT_SCHEMA_VERSION),
      targetMigrationVersion: Number(payload.compatibility?.targetMigrationVersion || CURRENT_MIGRATION_VERSION),
      backwardCompatible: payload.compatibility?.backwardCompatible !== false,
      upgradeNotes: payload.compatibility?.upgradeNotes ? String(payload.compatibility.upgradeNotes).trim() : undefined,
    },
    migrationIds: cleanLines(payload.migrationIds),
    isHistoricalIncomplete: false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    all[existingIdx] = record;
  } else {
    all.push(record);
  }
  const sorted = sortReleasesDescending(all);
  store.keys['ota_releases_v1'] = sorted;
  await syncOtaStoreDocToFirestore('ota_releases_v1', sorted);

  return res.json({ success: true, release: record, releases: sorted });
});

app.post('/api/developer/releases/:id/transition', requireDeveloper, async (req, res) => {
  ensureReleasesSeeded();
  const id = String(req.params.id || '').trim();
  const { targetStatus, reason, restoreBackupId } = req.body || {};
  const all = getStoredReleases();
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: `Release ${id} not found.` });
  }
  const current = all[idx];
  if (current.isHistoricalIncomplete) {
    return res.status(400).json({ success: false, error: 'Baseline historical record cannot change lifecycle status.' });
  }
  if (!targetStatus || !isValidReleaseStatusTransition(current.status, targetStatus)) {
    return res.status(400).json({
      success: false,
      error: `Invalid release status transition from ${current.status} to ${targetStatus}.`,
    });
  }

  let rollbackResult: any = null;
  if (targetStatus === 'ROLLED_BACK' && typeof restoreBackupId === 'string' && restoreBackupId.trim()) {
    rollbackResult = await restoreFromStoredBackup(restoreBackupId.trim(), `Developer Release Rollback (${id})`);
    if (!rollbackResult.success) {
      return res.status(rollbackResult.statusCode || 400).json({
        success: false,
        error: rollbackResult.error || 'Rollback backup restore failed.',
      });
    }
  }

  const updatedAll = getStoredReleases();
  const nextIdx = updatedAll.findIndex((r) => r.id === id);
  if (nextIdx >= 0) {
    updatedAll[nextIdx] = {
      ...updatedAll[nextIdx],
      status: targetStatus,
      updatedAt: Date.now(),
      ...(targetStatus === 'WITHDRAWN' ? { withdrawnAt: Date.now() } : {}),
    };
    store.keys['ota_releases_v1'] = sortReleasesDescending(updatedAll);
    await syncOtaStoreDocToFirestore('ota_releases_v1', store.keys['ota_releases_v1']);
  }

  if (targetStatus === 'ROLLED_BACK' || targetStatus === 'WITHDRAWN') {
    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: targetStatus === 'ROLLED_BACK' ? 'ROLLBACK_MIGRATION' : 'WITHDRAW_RELEASE',
        actor: 'Developer Console',
        releaseId: id,
        backupId: rollbackResult?.restoredBackupId,
        targetVersion: current.version,
        details: reason || `Release ${id} (${current.version}) transitioned to ${targetStatus}.`,
        status: 'SUCCESS',
      })
    );
  }

  return res.json({
    success: true,
    release: store.keys['ota_releases_v1'].find((r: any) => r.id === id),
    rollbackResult,
  });
});

app.post('/api/developer/releases/:id/publish', requireDeveloper, async (req, res) => {
  ensureReleasesSeeded();
  const id = String(req.params.id || '').trim();
  const all = getStoredReleases();
  const idx = all.findIndex((r) => r.id === id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: `Release ${id} not found.` });
  }
  const target = all[idx];
  if (target.isHistoricalIncomplete) {
    return res.status(400).json({ success: false, error: 'Baseline historical entry cannot be re-published.' });
  }

  const backupsBefore = getBackupIndex();
  const latestVerifiedBefore = backupsBefore.filter((b) => b.verified).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  const preflightIntegrity = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups: backupsBefore,
    recentSyncErrors: syncErrorsRing,
    checkedBy: `Pre-Publish Check (${id})`,
  });

  const validation = validateReleaseReadiness(target, all, preflightIntegrity, latestVerifiedBefore);
  if (!validation.ready) {
    return res.status(400).json({
      success: false,
      error: validation.errors[0] || 'Release failed readiness validation.',
      errors: validation.errors,
      warnings: validation.warnings,
      integrityReport: preflightIntegrity,
    });
  }

  // Step 1: Mandatory automatic verified PRE_UPDATE backup
  const preUpdateBackup = await createAndPersistBackup({
    createdBy: 'Release Update Lifecycle',
    reason: 'PRE_UPDATE',
    releaseId: id,
    note: `Automatic pre-update verified checkpoint before publishing ${target.versionName} ${target.version}`,
  });
  if (!preUpdateBackup || !preUpdateBackup.verified) {
    return res.status(500).json({
      success: false,
      error: 'Publish aborted: pre-update backup verification failed. Existing data remains untouched.',
    });
  }

  // Step 2: Execute pending sequential migrations up to targetMigrationVersion (rollback-safe)
  const migRes = runSequentialMigrations({
    keys: store.keys,
    actor: `Release ${id} (${target.version})`,
    targetVersion: target.compatibility?.targetMigrationVersion,
    createPreMigrationBackup: () => preUpdateBackup,
  });

  if (!migRes.success) {
    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: 'ROLLBACK_MIGRATION',
        actor: 'Release Update Lifecycle',
        backupId: preUpdateBackup.backupId,
        releaseId: id,
        targetVersion: target.version,
        details: `Migration failure prevented publication and rolled back cleanly: ${migRes.error}`,
        status: 'FAILED',
      })
    );
    return res.status(500).json({
      success: false,
      error: `Migration error prevented update publish; system safely preserved pre-update state: ${migRes.error}`,
      preUpdateBackupId: preUpdateBackup.backupId,
    });
  }

  // Step 3: Publish release & persist schema/migration/release artifacts atomically
  const now = Date.now();
  const nextReleases = getStoredReleases().map((r) =>
    r.id === id
      ? {
          ...r,
          status: 'PUBLISHED' as const,
          releaseDate: r.releaseDate || new Date(now).toISOString().slice(0, 10),
          publishedAt: now,
          publishedBy: 'Developer Console',
          updatedAt: now,
          preUpdateBackupId: preUpdateBackup.backupId,
        }
      : r
  );
  store.keys['ota_releases_v1'] = sortReleasesDescending(nextReleases);
  if (store.keys['ota_schema_state_v1']) {
    store.keys['ota_schema_state_v1'].appVersion = target.version;
    store.keys['ota_schema_state_v1'].lastUpdatedBy = 'Release Publish';
    store.keys['ota_schema_state_v1'].lastBackupId = preUpdateBackup.backupId;
  }

  await Promise.all([
    syncOtaStoreDocToFirestore('ota_releases_v1', store.keys['ota_releases_v1']),
    syncOtaStoreDocToFirestore('ota_schema_state_v1', store.keys['ota_schema_state_v1']),
    syncOtaStoreDocToFirestore('ota_migration_history_v1', store.keys['ota_migration_history_v1'] || []),
  ]);

  // Step 4: Post-update integrity scan
  const postIntegrity = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups: getBackupIndex(),
    recentSyncErrors: syncErrorsRing,
    checkedBy: `Post-Publish Verification (${id})`,
  });
  store.keys['ota_integrity_reports_v1'] = [postIntegrity];

  await appendRecoveryLog(
    createRecoveryLogEntry({
      action: 'PUBLISH_RELEASE',
      actor: 'Developer Console',
      backupId: preUpdateBackup.backupId,
      releaseId: id,
      targetVersion: target.version,
      details: `Published release ${target.versionName} ${target.version} cleanly after verified checkpoint ${preUpdateBackup.backupId}. Migrations applied: ${migRes.executedEntries.length}.`,
      status: 'SUCCESS',
    })
  );

  store.version = now;
  broadcastToClients('update', {
    version: store.version,
    changedKeys: { ota_settings_v3: store.keys['ota_settings_v3'] },
  });

  return res.json({
    success: true,
    release: store.keys['ota_releases_v1'].find((r: any) => r.id === id),
    preUpdateBackup,
    migrationsExecuted: migRes.executedEntries,
    postIntegrity,
  });
});

app.get('/api/developer/preservation/overview', requireDeveloper, (_req, res) => {
  ensureReleasesSeeded();
  const backups = getBackupIndex();
  const latestIntegrity = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups,
    recentSyncErrors: syncErrorsRing,
    checkedBy: 'Developer Console Overview',
  });
  store.keys['ota_integrity_reports_v1'] = [latestIntegrity];

  return res.json({
    success: true,
    schemaState: store.keys['ota_schema_state_v1'] || createInitialSchemaState(),
    migrationRegistry: MIGRATION_REGISTRY.map(({ up: _up, ...meta }) => ({
      ...meta,
      fromSchemaVersion: Math.max(0, meta.version - 1),
      toSchemaVersion: meta.version,
    })),
    migrationHistory: Array.isArray(store.keys['ota_migration_history_v1']) ? store.keys['ota_migration_history_v1'] : [],
    backups,
    recoveryLogs: getRecoveryLogs(),
    integrityReport: latestIntegrity,
    protectedCollections: BACKUP_PROTECTED_KEYS,
  });
});

app.post('/api/developer/backups/create', requireDeveloper, async (req, res) => {
  const { reason, note } = req.body || {};
  const validReasons: BackupMetadata['reason'][] = ['MANUAL', 'PRE_UPDATE', 'PRE_MIGRATION', 'PRE_RESTORE', 'SAFETY_CHECKPOINT'];
  const backupReason = validReasons.includes(reason) ? reason : 'MANUAL';
  try {
    const metadata = await createAndPersistBackup({
      createdBy: 'Developer Console',
      reason: backupReason,
      note: typeof note === 'string' && note.trim() ? note.trim() : undefined,
    });
    return res.json({ success: true, backup: metadata, backups: getBackupIndex() });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Backup creation failed.' });
  }
});

app.post('/api/developer/backups/:backupId/verify', requireDeveloper, async (req, res) => {
  const backupId = String(req.params.backupId || '').trim();
  const index = getBackupIndex();
  const idx = index.findIndex((b) => b.backupId === backupId);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: `Backup ${backupId} not found.` });
  }
  const meta = index[idx];
  const chunks = await loadBackupChunks(meta);
  const result = verifyAndDecodeBackupPackage(meta, chunks, CREDENTIAL_VAULT_KEY);

  index[idx] = {
    ...meta,
    verified: result.valid,
    verifiedAt: result.valid ? Date.now() : meta.verifiedAt,
  };
  store.keys['ota_backup_index_v1'] = index;
  await syncOtaStoreDocToFirestore('ota_backup_index_v1', index).catch(() => {});

  await appendRecoveryLog(
    createRecoveryLogEntry({
      action: 'VERIFY_BACKUP',
      actor: 'Developer Console',
      backupId,
      targetVersion: meta.appVersion,
      details: result.valid
        ? `Backup ${backupId} passed AES-256-GCM decryption and SHA-256 checksum verification.`
        : `Backup ${backupId} verification failed: ${result.errors.join('; ')}`,
      status: result.valid ? 'SUCCESS' : 'FAILED',
    })
  );

  return res.json({
    success: result.valid,
    verified: result.valid,
    errors: result.errors,
    backup: index[idx],
    collectionCounts: result.snapshot ? Object.keys(result.snapshot.keys).length : 0,
  });
});

app.post('/api/developer/backups/:backupId/restore', requireDeveloper, async (req, res) => {
  const backupId = String(req.params.backupId || '').trim();
  if (!backupId) {
    return res.status(400).json({ success: false, error: 'backupId is required.' });
  }
  const outcome = await restoreFromStoredBackup(backupId, 'Developer Console');
  if (!outcome.success) {
    return res.status(outcome.statusCode || 400).json({
      success: false,
      error: outcome.error,
      errors: outcome.errors,
    });
  }
  return res.json(outcome);
});

app.post('/api/developer/migrations/run', requireDeveloper, async (_req, res) => {
  const backupsBefore = getBackupIndex();
  const applied = new Set(store.keys['ota_schema_state_v1']?.appliedMigrations || []);
  const pending = MIGRATION_REGISTRY.filter((m) => !applied.has(m.migrationId));

  let preMigBackup: BackupMetadata | null = null;
  if (pending.length > 0) {
    preMigBackup = await createAndPersistBackup({
      createdBy: 'Developer Migration Runner',
      reason: 'PRE_MIGRATION',
      note: `Pre-migration backup before running ${pending.map((m) => m.migrationId).join(', ')}`,
    });
    if (!preMigBackup || !preMigBackup.verified) {
      return res.status(500).json({
        success: false,
        error: 'Migration aborted: could not create verified pre-migration backup.',
      });
    }
  }

  const migResult = runSequentialMigrations({
    keys: store.keys,
    actor: 'Developer Console',
    createPreMigrationBackup: () => preMigBackup || backupsBefore[0],
  });

  if (!migResult.success) {
    await syncOtaStoreDocToFirestore('ota_migration_history_v1', store.keys['ota_migration_history_v1'] || []).catch(() => {});
    return res.status(500).json({
      success: false,
      error: migResult.error,
      rolledBack: migResult.rolledBack,
      history: migResult.history,
    });
  }

  await Promise.all([
    syncOtaStoreDocToFirestore('ota_schema_state_v1', migResult.schemaState),
    syncOtaStoreDocToFirestore('ota_migration_history_v1', migResult.history),
    syncOtaStoreDocToFirestore('ota_releases_v1', store.keys['ota_releases_v1'] || DEFAULT_RELEASE_MANIFEST),
    syncOtaStoreDocToFirestore('ota_settings_v3', store.keys['ota_settings_v3']),
  ]);

  if (migResult.executedEntries.length > 0) {
    await appendRecoveryLog(
      createRecoveryLogEntry({
        action: 'MIGRATE',
        actor: 'Developer Console',
        backupId: preMigBackup?.backupId,
        targetVersion: migResult.schemaState.appVersion,
        details: `Applied ${migResult.executedEntries.length} sequential migration(s): ${migResult.executedEntries.map((e) => e.migrationId).join(', ')}`,
        status: 'SUCCESS',
      })
    );
  }

  return res.json({
    success: true,
    executedEntries: migResult.executedEntries,
    schemaState: migResult.schemaState,
    history: migResult.history,
    preMigrationBackup: preMigBackup,
  });
});

app.post('/api/developer/integrity/scan', requireDeveloper, (_req, res) => {
  const report = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups: getBackupIndex(),
    recentSyncErrors: syncErrorsRing,
    checkedBy: 'Developer Console Scan',
  });
  store.keys['ota_integrity_reports_v1'] = [report];
  return res.json({ success: true, report });
});

app.post('/api/developer/integrity/repair', requireDeveloper, async (req, res) => {
  const { action } = req.body || {};
  const allowed = ['BACKFILL_SETTINGS', 'CLEAR_ORPHANED_TEACHERS', 'CLEAN_STREAM_VIOLATIONS', 'CLEAR_MARKED_TEST_RECORDS'];
  if (!allowed.includes(action)) {
    return res.status(400).json({ success: false, error: 'Unsupported integrity repair action.' });
  }

  // Create verified pre-repair backup before applying any cleanup
  const preBackup = await createAndPersistBackup({
    createdBy: 'Developer Integrity Repair',
    reason: 'PRE_UPDATE',
    note: `Pre-repair checkpoint before ${action}`,
  });

  let affectedCount = 0;
  const changedKeys: Record<string, any> = {};

  if (action === 'BACKFILL_SETTINGS') {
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
    if (!store.keys['ota_settings_v3'] || typeof store.keys['ota_settings_v3'] !== 'object') {
      store.keys['ota_settings_v3'] = defaultSettings;
      affectedCount = Object.keys(defaultSettings).length;
    } else {
      for (const [sk, sv] of Object.entries(defaultSettings)) {
        if (store.keys['ota_settings_v3'][sk] === undefined) {
          store.keys['ota_settings_v3'][sk] = sv;
          affectedCount++;
        }
      }
    }
    if (affectedCount > 0) {
      await syncOtaStoreDocToFirestore('ota_settings_v3', store.keys['ota_settings_v3']);
      changedKeys['ota_settings_v3'] = store.keys['ota_settings_v3'];
    }
  } else if (action === 'CLEAR_ORPHANED_TEACHERS') {
    const teachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
    const validIds = new Set(teachers.map((t: any) => t?.id).filter(Boolean));
    for (const gridKey of ['ota_timetable_v2', 'ota_timetable_draft_v1'] as const) {
      const grid = store.keys[gridKey];
      if (!grid || typeof grid !== 'object') continue;
      let gridDirty = false;
      for (const cId of Object.keys(grid)) {
        if (cId === '_revisionId') continue;
        const days = grid[cId];
        if (!days || typeof days !== 'object') continue;
        for (const d of Object.keys(days)) {
          const periods = days[d];
          if (!periods || typeof periods !== 'object') continue;
          for (const p of Object.keys(periods)) {
            const cell = periods[p];
            if (!cell) continue;
            if (cell.teacherId && cell.teacherId !== 'SYSTEM' && !validIds.has(cell.teacherId)) {
              cell.teacherId = '';
              cell.teacherName = 'Unassigned';
              affectedCount++;
              gridDirty = true;
            }
            if (Array.isArray(cell.teacherIds)) {
              const filtered = cell.teacherIds.filter((tid: string) => tid === 'SYSTEM' || validIds.has(tid));
              if (filtered.length !== cell.teacherIds.length) {
                cell.teacherIds = filtered;
                affectedCount += cell.teacherIds.length - filtered.length;
                gridDirty = true;
              }
            }
          }
        }
      }
      if (gridDirty) {
        await syncOtaStoreDocToFirestore(gridKey, grid);
        changedKeys[gridKey] = grid;
      }
    }
  } else if (action === 'CLEAN_STREAM_VIOLATIONS') {
    const tt = store.keys['ota_timetable_v2'];
    if (tt && typeof tt === 'object') {
      for (const cId of Object.keys(tt)) {
        if (!/SS\d+A\d*/i.test(cId)) continue;
        const days = tt[cId];
        if (!days || typeof days !== 'object') continue;
        for (const d of Object.keys(days)) {
          const periods = days[d];
          if (!periods || typeof periods !== 'object') continue;
          for (const p of Object.keys(periods)) {
            const cell = periods[p];
            if (!cell) continue;
            const sId = String(cell.subjectId || '').toLowerCase();
            if (sId === 'eco_sci' || sId === 'yor_sci' || sId.endsWith('_bc')) {
              periods[p] = null;
              affectedCount++;
            }
          }
        }
      }
      if (affectedCount > 0) {
        await syncOtaStoreDocToFirestore('ota_timetable_v2', tt);
        changedKeys['ota_timetable_v2'] = tt;
      }
    }
  } else if (action === 'CLEAR_MARKED_TEST_RECORDS') {
    const teachers = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'] : Object.values(store.keys['ota_teachers_v3'] || {});
    const removed = teachers.filter((t: any) => isMarkedTestRecord(t));
    const kept = teachers.filter((t: any) => !isMarkedTestRecord(t));
    if (removed.length > 0) {
      affectedCount = removed.length;
      removed.forEach((r: any) => { if (r?.id) delete serverVault[r.id]; });
      store.keys['ota_teachers_v3'] = kept;
      await syncTeachersAndVaultToFirestore(kept);
      changedKeys['ota_teachers_v3'] = kept.map((t: any) => sanitizeTeacherRecord(t, false));
    }
  }

  if (Object.keys(changedKeys).length > 0) {
    store.version = Date.now();
    broadcastToClients('update', { version: store.version, changedKeys });
  }

  const nextReport = runDatabaseIntegrityCheck({
    keys: store.keys,
    backups: getBackupIndex(),
    recentSyncErrors: syncErrorsRing,
    checkedBy: `Post-Repair (${action})`,
  });
  store.keys['ota_integrity_reports_v1'] = [nextReport];

  await appendRecoveryLog(
    createRecoveryLogEntry({
      action: 'REPAIR_INTEGRITY',
      actor: 'Developer Console',
      preActionBackupId: preBackup?.backupId,
      details: `Safe integrity repair ${action} modified ${affectedCount} item(s). Checkpoint: ${preBackup?.backupId || 'none'}.`,
      status: 'SUCCESS',
    })
  );

  return res.json({
    success: true,
    action,
    affectedCount,
    preRepairBackupId: preBackup?.backupId,
    report: nextReport,
  });
});


// Vite & Static file serving
function startServer() {
  const isCompiledBundle = typeof __filename !== 'undefined' && __filename.endsWith('.cjs');
  const isProdServing = process.env.NODE_ENV === 'production' || (isCompiledBundle && process.env.NODE_ENV !== 'test');
  let viteServerInstance: any = null;

  if (!isProdServing && process.env.NODE_ENV !== 'test') {
    let viteMiddleware: express.RequestHandler | null = null;
    const viteReadyPromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          allowedHosts: true
        },
        appType: 'spa'
      });
      viteServerInstance = vite;
      viteMiddleware = vite.middlewares;
    })().catch((err) => {
      console.error('[Vite Dev Server] Failed to initialize middleware:', err);
      throw err;
    });

    app.use((req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      if (viteMiddleware) return viteMiddleware(req, res, next);
      viteReadyPromise
        .then(() => (viteMiddleware ? viteMiddleware(req, res, next) : next()))
        .catch(next);
    });
  } else if (isProdServing) {
    const cwdDist = path.join(process.cwd(), 'dist');
    const bundleDist = typeof __dirname !== 'undefined' ? __dirname : cwdDist;
    const distPath = fs.existsSync(path.join(cwdDist, 'index.html')) ? cwdDist : bundleDist;

    app.use(express.static(distPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      }
    }));

    app.use('/api', (_req, res) => {
      return res.status(404).json({ success: false, error: 'API endpoint not found' });
    });

    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        return res.sendFile(path.join(distPath, 'index.html'));
      }
      next();
    });
  }

  // Bind HTTP port immediately so dev & Render port probes succeed right away
  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT} (mode=${isProdServing ? 'production' : (process.env.NODE_ENV || 'development')})`);
  });

  httpServer.on('error', (err: any) => {
    console.error(`[Server] HTTP listen error on port ${PORT}:`, err?.message || err);
    if (err?.code === 'EADDRINUSE') {
      process.exit(1);
    }
  });

  // Single-pass hydration via Firestore onSnapshot listener (cuts startup reads in half — no duplicate .get() + onSnapshot!)
  (async () => {
    const emptyHydration = (): HydrationResult => ({
      success: false,
      hydratedDocIds: new Set<string>(),
      modified: false,
    });
    let hydResult: HydrationResult = emptyHydration();
    try {
      hydResult = await hydrateAndListenOnce(12000);
      const hydrated = hydResult.success === true;
      const pwMigrated = runPasswordMigration();
      const preSeedTeachersCount = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'].length : 0;
      const { seededKeys } = seedDefaultStoreData();
      const postSeedTeachersCount = Array.isArray(store.keys['ota_teachers_v3']) ? store.keys['ota_teachers_v3'].length : 0;
      populateServerVaultFromMemory();
      if (hydrated && (pwMigrated || postSeedTeachersCount !== preSeedTeachersCount)) {
        await syncTeachersAndVaultToFirestore().catch(() => {});
        if (pwMigrated && store.keys['ota_admins']) {
          await syncOtaStoreDocToFirestore('ota_admins', (Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'])).map(sanitizeAdminRecord)).catch(() => {});
        }
      }
      const safeKeysToSync = resolveStartupSeedKeysToSync({
        hydrated,
        hydratedDocIds: hydResult.hydratedDocIds,
        seededKeys,
      });
      if (safeKeysToSync.length > 0) {
        const PERSISTABLE_BASELINE_KEYS = ['ota_schools_v1', 'ota_classes', 'ota_subjects_v2', 'ota_rooms', 'ota_settings_v3', 'ota_timetable_metadata_v1'];
        for (const seedKey of safeKeysToSync) {
          if (seedKey === 'ota_admins' && !pwMigrated && store.keys['ota_admins']) {
            await syncOtaStoreDocToFirestore('ota_admins', (Array.isArray(store.keys['ota_admins']) ? store.keys['ota_admins'] : Object.values(store.keys['ota_admins'])).map(sanitizeAdminRecord)).catch(() => {});
          } else if (PERSISTABLE_BASELINE_KEYS.includes(seedKey) && store.keys[seedKey] !== undefined) {
            await syncOtaStoreDocToFirestore(seedKey, store.keys[seedKey]).catch(() => {});
          }
        }
      }
      await runStartupPreservationAndMigrations(hydrated);
      if (hydrated) {
        await reconcileStaleTeacherBindingsOnStartup().catch((err) => {
          console.warn('[AutoBind] Startup reconciliation skipped:', err);
        });
      }
      // Note: scheduleFirestoreListenerReconnect handles quota cooldown (15m) & transient backoff automatically
      if (!hydrated && !hydResult.quotaExceeded && !getFirestoreHealthState().quotaExceeded && !unsubscribeStoreListener) {
        scheduleFirestoreListenerReconnect();
      }
    } catch (err) {
      console.error('[Server Startup] Initialization notice:', err);
      seedDefaultStoreData();
      populateServerVaultFromMemory();
      ensureReleasesSeeded();
    } finally {
      resolveStartupReady();
    }
  })();

  const gracefulShutdown = (signal: string) => {
    console.log(`[Server] Received ${signal}, shutting down gracefully...`);
    clearInterval(sseHeartbeatTimer);
    clearInterval(maintenanceTimer);
    stopServerFirestoreListeners();
    for (const client of sseClients) {
      try { client.res.end(); } catch {}
    }
    sseClients = [];
    Promise.resolve(
      viteServerInstance && typeof viteServerInstance.close === 'function'
        ? viteServerInstance.close().catch(() => {})
        : undefined
    ).finally(() => {
      httpServer.close(() => {
        process.exit(0);
      });
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

startServer();
