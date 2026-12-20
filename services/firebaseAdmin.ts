import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import fs from 'fs';
import firebaseConfigJson from '../firebase-applet-config.json' with { type: 'json' };
import { enforceListRetentionAndBudget, FIRESTORE_SAFE_DOC_BYTES, getUtf8ByteLength } from './retention';

const projectId = process.env.VITE_FIREBASE_PROJECT_ID || firebaseConfigJson.projectId || 'ota-smart-timetable';
const firestoreDatabaseId = firebaseConfigJson.firestoreDatabaseId;

function parseServiceAccountJson(raw: string): any {
  const trimmed = raw.trim();
  const jsonText = trimmed.startsWith('{')
    ? trimmed
    : Buffer.from(trimmed, 'base64').toString('utf8');
  const sa = JSON.parse(jsonText);
  if (sa && typeof sa.private_key === 'string') {
    sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  }
  return sa;
}

function getCredential() {
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath && fs.existsSync(credPath)) {
    try {
      const sa = parseServiceAccountJson(fs.readFileSync(credPath, 'utf8'));
      console.log('[FirebaseAdmin] Loaded service account from file:', credPath);
      return cert(sa);
    } catch (e) {
      console.error('[FirebaseAdmin] Failed to parse service account JSON file:', e);
    }
  }

  const credJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (credJson && credJson.trim()) {
    try {
      const sa = parseServiceAccountJson(credJson);
      console.log('[FirebaseAdmin] Loaded service account from environment variable');
      return cert(sa);
    } catch (e) {
      console.error('[FirebaseAdmin] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY env var:', e);
    }
  }

  const fallbackPaths = ['./secrets/serviceAccountKey.json', './serviceAccountKey.json'];
  for (const p of fallbackPaths) {
    if (fs.existsSync(p)) {
      try {
        const sa = parseServiceAccountJson(fs.readFileSync(p, 'utf8'));
        console.log('[FirebaseAdmin] Loaded service account from fallback path:', p);
        return cert(sa);
      } catch (e) {
        console.error('[FirebaseAdmin] Failed to parse service account at:', p, e);
      }
    }
  }

  return undefined;
}

const credential = getCredential();
if (!credential) {
  if (process.env.NODE_ENV === 'production') {
    console.error('[FirebaseAdmin] FATAL: Missing Firebase Admin service account credentials in production. Set FIREBASE_SERVICE_ACCOUNT_KEY or GOOGLE_APPLICATION_CREDENTIALS_PATH.');
    process.exit(1);
  } else {
    console.warn('[FirebaseAdmin] Warning: Firebase Admin service account credentials not found. Privileged Firestore reads/writes require Admin SDK credentials.');
  }
}

const appAdmin = getApps().length === 0
  ? initializeApp(
      credential ? { credential, projectId } : { projectId }
    )
  : getApp();

export const adminDb = firestoreDatabaseId ? getFirestore(appAdmin, firestoreDatabaseId) : getFirestore(appAdmin);
export const adminAuth = getAuth(appAdmin);
export const hasAdminCredentials = !!credential;

const keyWriteQueues = new Map<string, Promise<any>>();
const keyLastWriteTimestamp = new Map<string, number>();

function nextMonotonicWriteTimestamp(key: string): number {
  const now = Date.now();
  const prev = keyLastWriteTimestamp.get(key) || 0;
  const next = now > prev ? now : prev + 1;
  keyLastWriteTimestamp.set(key, next);
  return next;
}

export function getLastFirestoreWriteAt(key: string): number {
  return keyLastWriteTimestamp.get(key) || 0;
}

function enqueueFirestoreKeyWrite<R>(key: string, fn: () => Promise<R>): Promise<R> {
  const prev = keyWriteQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(() => undefined, () => undefined);
  keyWriteQueues.set(key, cleanup);
  cleanup.then(() => {
    if (keyWriteQueues.get(key) === cleanup) {
      keyWriteQueues.delete(key);
    }
  });
  return next;
}

export function isFirestoreKeyWriteActive(key: string): boolean {
  return keyWriteQueues.has(key);
}

const FIRESTORE_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const FIRESTORE_READ_TIMEOUT_MS = 7000;
const FIRESTORE_TX_TIMEOUT_MS = 10000;

let firestoreQuotaExceededUntil = 0;
let lastFirestoreErrorMessage = '';

export function isFirestoreQuotaError(err: any): boolean {
  if (!err) return false;
  const code = err?.code;
  const status = err?.status;
  const message = String(err?.message || err?.details || err || '');
  return (
    code === 8 ||
    code === 'resource-exhausted' ||
    status === 'RESOURCE_EXHAUSTED' ||
    /RESOURCE_EXHAUSTED|Quota exceeded|read limit|daily limit/i.test(message)
  );
}

export function markFirestoreError(err: any): boolean {
  const isQuota = isFirestoreQuotaError(err);
  lastFirestoreErrorMessage = String(err?.message || err || 'Firestore error');
  if (isQuota) {
    firestoreQuotaExceededUntil = Math.max(
      firestoreQuotaExceededUntil,
      Date.now() + FIRESTORE_QUOTA_COOLDOWN_MS
    );
  }
  return isQuota;
}

export function clearFirestoreQuotaState(): void {
  firestoreQuotaExceededUntil = 0;
  lastFirestoreErrorMessage = '';
}

export function getFirestoreHealthState(): {
  quotaExceeded: boolean;
  quotaExceededUntil: number;
  lastError: string;
} {
  const now = Date.now();
  return {
    quotaExceeded: firestoreQuotaExceededUntil > now,
    quotaExceededUntil: firestoreQuotaExceededUntil > now ? firestoreQuotaExceededUntil : 0,
    lastError: lastFirestoreErrorMessage,
  };
}

export interface FirestoreDocReadResult<T = any> {
  ok: boolean;
  exists: boolean;
  data?: T;
  quotaExceeded?: boolean;
  error?: string;
}

function withTimeout<R>(promise: Promise<R>, timeoutMs: number, label: string): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return new Promise<R>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export async function getOtaStoreDocWithStatus<T = any>(key: string): Promise<FirestoreDocReadResult<T>> {
  if (!credential || !adminDb) {
    return { ok: false, exists: false, error: 'Firebase Admin SDK credentials unavailable.' };
  }
  if (getFirestoreHealthState().quotaExceeded) {
    return {
      ok: false,
      exists: false,
      quotaExceeded: true,
      error: 'Database read limit reached for today.',
    };
  }
  try {
    const snap = await withTimeout(
      adminDb.collection('ota_app_store').doc(key).get(),
      FIRESTORE_READ_TIMEOUT_MS,
      `Firestore get(${key})`
    );
    clearFirestoreQuotaState();
    return {
      ok: true,
      exists: snap.exists,
      data: snap.exists ? (snap.data()?.payload as T) : undefined,
    };
  } catch (err: any) {
    const quotaExceeded = markFirestoreError(err);
    console.warn(`[Firestore Cloud Sync] getOtaStoreDocWithStatus(${key}) notice:`, err?.message || err);
    return {
      ok: false,
      exists: false,
      quotaExceeded,
      error: err?.message || String(err),
    };
  }
}

export async function getOtaStoreDocFromFirestore(key: string): Promise<any | undefined> {
  const res = await getOtaStoreDocWithStatus(key);
  return res.ok && res.exists ? res.data : undefined;
}

export function syncOtaStoreDocToFirestore(key: string, payload: any): Promise<boolean> {
  return enqueueFirestoreKeyWrite(key, async () => {
    try {
      let cleanPayload = JSON.parse(JSON.stringify(payload ?? null));
      if (key === 'app_state' && cleanPayload && typeof cleanPayload === 'object' && cleanPayload.keys) {
        // Prevent 1MB limit exceed: individual documents store timetables & history authoritatively
        const shallowKeys = { ...cleanPayload.keys };
        delete shallowKeys.ota_timetable_v2;
        delete shallowKeys.ota_timetable_published_v2;
        delete shallowKeys.ota_history_v2;
        cleanPayload = { ...cleanPayload, keys: shallowKeys };
      }
      if (Array.isArray(cleanPayload)) {
        cleanPayload = enforceListRetentionAndBudget(key, cleanPayload);
      }
      const docBytes = getUtf8ByteLength({ payload: cleanPayload, updatedAt: Date.now() });
      if (docBytes > 980_000) {
        console.warn(`[Firestore Cloud Sync] Document ${key} size (${docBytes} bytes) approaches Firestore 1 MiB limit; skipping unsafe oversized write.`);
        return false;
      } else if (docBytes > FIRESTORE_SAFE_DOC_BYTES) {
        console.warn(`[Firestore Cloud Sync] Document ${key} payload size (${docBytes} bytes) exceeds 720 KB safe target.`);
      }
      const now = nextMonotonicWriteTimestamp(key);
      if (credential && adminDb) {
        await withTimeout(
          adminDb.collection('ota_app_store').doc(key).set({
            payload: cleanPayload,
            updatedAt: now
          }),
          FIRESTORE_TX_TIMEOUT_MS,
          `Firestore set(${key})`
        );
        return true;
      }
      return false;
    } catch (err) {
      markFirestoreError(err);
      console.warn(`[Firestore Cloud Sync] syncOtaStoreDocToFirestore(${key}) notice:`, err);
      return false;
    }
  });
}

export function updateOtaStoreListInFirestore<T = any>(
  key: string,
  mutator: (currentList: T[]) => T[],
  options?: { fallbackIfMissing?: T[]; allowEmpty?: boolean }
): Promise<T[] | null> {
  return enqueueFirestoreKeyWrite(key, async () => {
    if (getFirestoreHealthState().quotaExceeded) {
      console.warn(`[Firestore Cloud Sync] Skipping updateOtaStoreListInFirestore(${key}) during read quota cooldown.`);
      return null;
    }

    const normalizeList = (raw: any): T[] => {
      if (Array.isArray(raw)) return raw.filter((i: any) => i !== null && i !== undefined);
      if (raw && typeof raw === 'object') return Object.values(raw).filter((i: any) => i !== null && i !== undefined) as T[];
      return [];
    };

    const resolveStartingList = (exists: boolean, rawPayload: any): T[] => {
      const remoteList = exists ? normalizeList(rawPayload) : [];
      if (
        remoteList.length === 0 &&
        !options?.allowEmpty &&
        Array.isArray(options?.fallbackIfMissing) &&
        options!.fallbackIfMissing!.length > 0
      ) {
        return JSON.parse(JSON.stringify(options!.fallbackIfMissing!));
      }
      return remoteList;
    };

    const runOnce = async (): Promise<T[] | null> => {
      const now = nextMonotonicWriteTimestamp(key);
      if (credential && adminDb) {
        const docRef = adminDb.collection('ota_app_store').doc(key);
        return await withTimeout(
          adminDb.runTransaction(async (tx) => {
            const snap = await tx.get(docRef);
            const current = resolveStartingList(snap.exists, snap.exists ? snap.data()?.payload : undefined);
            const mutated = JSON.parse(JSON.stringify(mutator([...current])));
            const next = enforceListRetentionAndBudget(key, Array.isArray(mutated) ? mutated : []);
            tx.set(docRef, { payload: next, updatedAt: now });
            return next;
          }),
          FIRESTORE_TX_TIMEOUT_MS,
          `Firestore transaction(${key})`
        );
      }
      return null;
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await runOnce();
        if (res !== null) clearFirestoreQuotaState();
        return res;
      } catch (err: any) {
        const quotaErr = markFirestoreError(err);
        const isTimeout = /timed out/i.test(String(err?.message || ''));
        if (quotaErr || isTimeout || attempt === 2) {
          console.warn(`[Firestore Cloud Sync] updateOtaStoreListInFirestore(${key}) notice:`, err?.message || err);
          return null;
        }
        await new Promise(r => setTimeout(r, 100 * (attempt + 1)));
      }
    }
    return null;
  });
}

export function deleteOtaStoreDocFromFirestore(key: string): Promise<boolean> {
  return enqueueFirestoreKeyWrite(key, async () => {
    try {
      if (credential && adminDb) {
        await adminDb.collection('ota_app_store').doc(key).delete();
        return true;
      }
      return false;
    } catch (err) {
      console.warn(`[Firestore Cloud Sync] deleteOtaStoreDocFromFirestore(${key}) notice:`, err);
      return false;
    }
  });
}

export async function syncSchoolDocToFirestore(school: any): Promise<boolean> {
  try {
    if (!school || !school.id) return false;
    const cleanSchool = JSON.parse(JSON.stringify(school));
    if (credential && adminDb) {
      await adminDb.collection('schools').doc(school.id).set(cleanSchool);
      return true;
    }
    return false;
  } catch (err) {
    console.info(`[Firestore Cloud Sync] syncSchoolDocToFirestore(${school?.id}) handled:`, err);
    return false;
  }
}

export async function deleteSchoolDocFromFirestore(schoolId: string): Promise<boolean> {
  try {
    if (!schoolId) return false;
    if (credential && adminDb) {
      await adminDb.collection('schools').doc(schoolId).delete();
      return true;
    }
    return false;
  } catch (err) {
    console.info(`[Firestore Cloud Sync] deleteSchoolDocFromFirestore(${schoolId}) handled:`, err);
    return false;
  }
}

export default appAdmin;



