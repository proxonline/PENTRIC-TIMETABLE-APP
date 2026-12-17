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

  console.log('[FirebaseAdmin] No explicit service account key configured; using Firestore client SDK sync.');
  return undefined;
}

const credential = getCredential();

const appAdmin = getApps().length === 0 
  ? initializeApp(
      credential ? { credential, projectId } : { projectId }
    )
  : getApp();

export const adminDb = firestoreDatabaseId ? getFirestore(appAdmin, firestoreDatabaseId) : getFirestore(appAdmin);
export const adminAuth = getAuth(appAdmin);

// Reliable direct Firestore writer for ota_app_store using Firebase JS Client SDK
import { initializeApp as initClientApp, getApps as getClientApps } from 'firebase/app';
import { 
  getFirestore as getClientFirestore, 
  initializeFirestore as initClientFirestore, 
  memoryLocalCache as clientMemoryLocalCache,
  setLogLevel as setClientLogLevel,
  doc as clientDoc, 
  getDoc as clientGetDoc,
  setDoc as clientSetDoc, 
  deleteDoc as clientDeleteDoc,
  runTransaction as clientRunTransaction
} from 'firebase/firestore';

try {
  setClientLogLevel('silent');
} catch {}

const clientApp = getClientApps().length === 0
  ? initClientApp(firebaseConfigJson)
  : getClientApps()[0];

let clientDbInstance: any;
try {
  const clientOptions = {
    localCache: clientMemoryLocalCache(),
    experimentalForceLongPolling: true,
    useFetchStreams: false
  };
  clientDbInstance = firestoreDatabaseId
    ? initClientFirestore(clientApp, clientOptions, firestoreDatabaseId)
    : initClientFirestore(clientApp, clientOptions);
} catch {
  clientDbInstance = firestoreDatabaseId
    ? getClientFirestore(clientApp, firestoreDatabaseId)
    : getClientFirestore(clientApp);
}

export const clientDb = clientDbInstance;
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

export async function getOtaStoreDocFromFirestore(key: string): Promise<any | undefined> {
  try {
    if (credential && adminDb) {
      const snap = await adminDb.collection('ota_app_store').doc(key).get();
      return snap.exists ? snap.data()?.payload : undefined;
    }
    if (clientDb) {
      const snap = await clientGetDoc(clientDoc(clientDb, 'ota_app_store', key));
      return snap.exists() ? snap.data()?.payload : undefined;
    }
    return undefined;
  } catch (err) {
    console.warn(`[Firestore Cloud Sync] getOtaStoreDocFromFirestore(${key}) notice:`, err);
    return undefined;
  }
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
        await adminDb.collection('ota_app_store').doc(key).set({
          payload: cleanPayload,
          updatedAt: now
        });
        return true;
      }
      if (clientDb) {
        await clientSetDoc(clientDoc(clientDb, 'ota_app_store', key), {
          payload: cleanPayload,
          updatedAt: now
        });
        return true;
      }
      return false;
    } catch (err) {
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
        return await adminDb.runTransaction(async (tx) => {
          const snap = await tx.get(docRef);
          const current = resolveStartingList(snap.exists, snap.exists ? snap.data()?.payload : undefined);
          const mutated = JSON.parse(JSON.stringify(mutator([...current])));
          const next = enforceListRetentionAndBudget(key, Array.isArray(mutated) ? mutated : []);
          tx.set(docRef, { payload: next, updatedAt: now });
          return next;
        });
      }
      if (clientDb) {
        const docRef = clientDoc(clientDb, 'ota_app_store', key);
        return await clientRunTransaction(clientDb, async (tx) => {
          const snap = await tx.get(docRef);
          const current = resolveStartingList(snap.exists(), snap.exists() ? snap.data()?.payload : undefined);
          const mutated = JSON.parse(JSON.stringify(mutator([...current])));
          const next = enforceListRetentionAndBudget(key, Array.isArray(mutated) ? mutated : []);
          tx.set(docRef, { payload: next, updatedAt: now });
          return next;
        });
      }
      return null;
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await runOnce();
      } catch (err) {
        if (attempt === 2) {
          console.warn(`[Firestore Cloud Sync] updateOtaStoreListInFirestore(${key}) notice:`, err);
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
      if (clientDb) {
        await clientDeleteDoc(clientDoc(clientDb, 'ota_app_store', key));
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
    if (clientDb) {
      await clientSetDoc(clientDoc(clientDb, 'schools', school.id), cleanSchool);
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
    if (clientDb) {
      await clientDeleteDoc(clientDoc(clientDb, 'schools', schoolId));
      return true;
    }
    return false;
  } catch (err) {
    console.info(`[Firestore Cloud Sync] deleteSchoolDocFromFirestore(${schoolId}) handled:`, err);
    return false;
  }
}

export default appAdmin;


