import { Teacher, TimetableGrid, Subject, HistoryEntry, SwapRequest, AppNotification, AppSettings, ChatMessage, AdminUser, Class, Room, ExamSession, TeacherAbsence, AuditLogEntry, School, AcademicLevel, SlotBudgetInfo, TimetableMetadata, JambConfig, JambSubject, JambAssignment } from '../types';
import { ALL_SUBJECTS, ALL_CLASSES } from '../constants';
import { getSubjectStream, getClassStream } from './curriculum_eligibility';
import { validateAutomatedSwap } from './clashDetection';
import { DEFAULT_JAMB_CONFIG, normalizeJambConfig, normalizeJambSubject, normalizeJambAssignment } from './jamb';
import bcrypt from 'bcryptjs';
import { auth, signInWithCustomToken } from './firebase';
import { enforceListRetentionAndBudget, MAX_PROFILE_PICTURE_CHARS } from './retention';

const KEYS = {
  TEACHERS: 'ota_teachers_v3',
  TIMETABLE: 'ota_timetable_v2',
  TIMETABLE_DRAFT: 'ota_timetable_draft_v1',
  TIMETABLE_METADATA: 'ota_timetable_metadata_v1',
  ADMIN_SESSION: 'ota_admin_session_id',
  TEACHER_SESSION: 'ota_teacher_session',
  HISTORY: 'ota_history_v2',
  REQUESTS: 'ota_requests_v2',
  NOTIFICATIONS: 'ota_notifications_v2',
  THEME: 'ota_theme',
  SETTINGS: 'ota_settings_v3',
  CHAT: 'ota_chat_messages',
  ADMINS: 'ota_admins',
  CLASSES: 'ota_classes',
  SUBJECTS: 'ota_subjects_v2',
  ROOMS: 'ota_rooms',
  EXAMS: 'ota_exams',
  ABSENCES: 'ota_absences_v1',
  AUDIT_LOGS: 'ota_audit_logs_v1',
  AUTH_TOKEN: 'ota_auth_token',
  FIREBASE_CUSTOM_TOKEN: 'ota_firebase_custom_token',
  TUTORIAL_SEEN: 'ota_tutorial_seen_v1',
  APP_WALKTHROUGH: 'ota_app_walkthrough_complete',
  SCHOOLS: 'ota_schools_v1',
  CURRENT_SCHOOL: 'ota_current_school',
  JAMB_CONFIG: 'ota_jamb_config_v1',
  JAMB_SUBJECTS: 'ota_jamb_subjects_v1',
  JAMB_ASSIGNMENTS: 'ota_jamb_assignments_v1'
};

const SYNC_KEYS = [
  KEYS.TEACHERS,
  KEYS.TIMETABLE,
  KEYS.TIMETABLE_DRAFT,
  KEYS.TIMETABLE_METADATA,
  KEYS.HISTORY,
  KEYS.REQUESTS,
  KEYS.NOTIFICATIONS,
  KEYS.SETTINGS,
  KEYS.CHAT,
  KEYS.ADMINS,
  KEYS.CLASSES,
  KEYS.SUBJECTS,
  KEYS.ROOMS,
  KEYS.EXAMS,
  KEYS.ABSENCES,
  KEYS.AUDIT_LOGS,
  KEYS.THEME,
  KEYS.SCHOOLS,
  KEYS.JAMB_CONFIG,
  KEYS.JAMB_SUBJECTS,
  KEYS.JAMB_ASSIGNMENTS
];

const INTERNAL_FIRESTORE_KEYS = new Set([
  'ota_server_vault_v1',
  'ota_pending_verifications_v1',
  'ota_pending_password_resets_v1',
  'ota_backup_index_v1',
  'ota_recovery_logs_v1',
  'ota_schema_state_v1',
  'ota_migration_history_v1',
  'ota_releases_v1',
  'ota_release_acks_v1',
  'ota_integrity_reports_v1',
  'app_state'
]);

function isInternalFirestoreKey(key: string): boolean {
  return INTERNAL_FIRESTORE_KEYS.has(key) || key.startsWith('ota_backup_');
}

export const DEFAULT_SCHOOLS: School[] = [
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

// Strictly in-memory store: zero data is saved locally on any device (Firebase Firestore is the single source of truth)
const memStore = new Map<string, string>();
const recentDeletedTeacherTombstones = new Map<string, number>();

function purgeLegacyLocalStorage() {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith('ota_') || k.startsWith('pentric_'))) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(k => {
      try { window.localStorage.removeItem(k); } catch {}
    });
  } catch {}
  try {
    const sKeysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && (k.startsWith('ota_') || k.startsWith('pentric_'))) {
        sKeysToRemove.push(k);
      }
    }
    sKeysToRemove.forEach(k => {
      try { window.sessionStorage.removeItem(k); } catch {}
    });
  } catch {}
}

purgeLegacyLocalStorage();

const keyVersions = new Map<string, number>();
let globalStoreVersion = 0;

const parsedCache = new Map<string, { sig: string; value: any }>();
let teacherPictureMapCache: { version: number; map: Map<string, string | undefined> } | null = null;

function bumpKeyVersion(key: string): void {
  globalStoreVersion += 1;
  keyVersions.set(key, (keyVersions.get(key) || 0) + 1);
  parsedCache.delete(key);
  if (key === KEYS.TEACHERS) {
    teacherPictureMapCache = null;
  }
  if (key === KEYS.CURRENT_SCHOOL || key === KEYS.SCHOOLS) {
    parsedCache.delete(KEYS.CURRENT_SCHOOL);
    parsedCache.delete(KEYS.SUBJECTS);
  }
}

function getKeySig(key: string): string {
  return String(keyVersions.get(key) || 0);
}

function memGet(key: string): string | null {
  return memStore.has(key) ? memStore.get(key)! : null;
}

function memSet(key: string, value: string): void {
  if (memStore.get(key) === value) return;
  memStore.set(key, value);
  bumpKeyVersion(key);
}

function memRemove(key: string): void {
  if (!memStore.has(key)) return;
  memStore.delete(key);
  bumpKeyVersion(key);
}

function sanitizeTeacherForFirestore(teacher: any): any {
  if (!teacher || typeof teacher !== 'object') return teacher;
  const { password, recoveryCode, calendarToken, ...safe } = teacher;
  if (typeof safe.profilePicture === 'string' && safe.profilePicture.length > MAX_PROFILE_PICTURE_CHARS) {
    delete safe.profilePicture;
  }
  return safe;
}

// Helper to safely parse array data from string/JSON/object payloads
function safeParseArray<T>(data: string | null, defaultValue: T[] = []): T[] {
  if (!data) return defaultValue;
  try {
    const parsed = JSON.parse(data);
    let arr: any[] = [];
    if (Array.isArray(parsed)) {
      arr = parsed;
    } else if (parsed && typeof parsed === 'object' && parsed !== null) {
      arr = Object.values(parsed);
    } else {
      return defaultValue;
    }
    return arr.filter((item): item is T => item !== null && item !== undefined && typeof item === 'object');
  } catch {
    return defaultValue;
  }
}

// --- CLOUD REALTIME SYNC (FIREBASE FIRESTORE + SERVER SSE/POLL) ---
class CloudSync {
  private listeners: ((showIndicator?: boolean) => void)[] = [];
  private connectionListeners: ((connected: boolean) => void)[] = [];
  public ready = false;
  public isConnected = false;
  public isApiConnected = false;
  public isFirestoreConnected = false;
  private readyListeners: (() => void)[] = [];
  private recentErrors: Array<{ timestamp: number; operation: string; error: string; code?: string }> = [];
  public serverSyncVersion = 0;
  private sseSource: EventSource | null = null;
  private isSseOpen = false;
  private lastSseActivity = 0;
  private syncInterval: any = null;
  private notifyTimer: any = null;
  private pendingNotifyIndicator = false;
  private visibilityListenerBound = false;
  private keyWriteQueues = new Map<string, Promise<void>>();
  public lastFirestoreTimestamps: Record<string, number> = {};
  public lastLocalTimetableMutation = 0;

  public isKeyWriteActive(key: string): boolean {
    return this.keyWriteQueues.has(key);
  }

  private enqueueKeyOp(key: string, fn: () => Promise<void>): Promise<void> {
    const prev = this.keyWriteQueues.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.then(() => undefined, () => undefined);
    this.keyWriteQueues.set(key, cleanup);
    cleanup.then(() => {
      if (this.keyWriteQueues.get(key) === cleanup) {
        this.keyWriteQueues.delete(key);
      }
    });
    return next;
  }

  private getDeletedTeacherIds(): string[] {
    const now = Date.now();
    for (const [id, ts] of recentDeletedTeacherTombstones.entries()) {
      if (now - ts > 30000) {
        recentDeletedTeacherTombstones.delete(id);
      }
    }
    return Array.from(recentDeletedTeacherTombstones.keys());
  }

  private updateConnectionStatus(api?: boolean, firestore?: boolean) {
    if (api !== undefined) this.isApiConnected = api;
    if (firestore !== undefined) this.isFirestoreConnected = firestore;
    const newOverall = this.isApiConnected || this.isFirestoreConnected;
    if (this.isConnected !== newOverall) {
      this.isConnected = newOverall;
      this.connectionListeners.forEach(l => l(newOverall));
    }
  }

  constructor() {
    if (typeof window !== 'undefined') {
      setTimeout(() => this.markReady(), 1200);
      this.fetchLatestFromApi(true).catch(() => {
        this.markReady();
      });
      this.initSSESync();
      this.startFallbackSyncLoop();
    }
  }

  private logSyncError(operation: string, err: any) {
    const code = err?.code || err?.name;
    const msg = err?.message || String(err);
    if (code === 'unavailable' || msg.includes('Could not reach Cloud Firestore backend') || msg.includes('offline')) {
      this.updateConnectionStatus(undefined, false);
      return;
    }
    console.warn(`[CloudSync Notice - ${operation}] Code: ${code || 'UNKNOWN'}, Message: ${msg}`);
    this.recentErrors.unshift({
      timestamp: Date.now(),
      operation,
      error: msg,
      code
    });
    if (this.recentErrors.length > 20) {
      this.recentErrors.pop();
    }
  }

  public getRecentErrors() {
    return [...this.recentErrors];
  }

  private markReady() {
    if (!this.ready) {
      this.ready = true;
      this.readyListeners.forEach(l => l());
      this.readyListeners = [];
    }
  }

  private applyKeysToStore(keysData: Record<string, any>, source: 'FIRESTORE' | 'API' | 'SSE' = 'FIRESTORE'): boolean {
    let changed = false;
    const isAdminSessionActive = !!memGet(KEYS.ADMIN_SESSION);

    // If an API poll/event returned an unauthenticated PUBLIC projection while an admin is logged in,
    // never let the public projection strip admin-only data or pending teachers.
    const isPublicProjectionFromApi =
      source !== 'FIRESTORE' &&
      isAdminSessionActive &&
      keysData[KEYS.ADMINS] === undefined &&
      keysData[KEYS.TEACHERS] !== undefined &&
      Object.keys(keysData).length > 4;

    const keysToProcess = Object.keys(keysData).sort((a, b) => {
      if (a === KEYS.TIMETABLE_METADATA) return -1;
      if (b === KEYS.TIMETABLE_METADATA) return 1;
      return 0;
    });

    keysToProcess.forEach(k => {
      if (!SYNC_KEYS.includes(k)) return;
      if (this.isKeyWriteActive(k)) return;
      const payload = keysData[k];
      if (payload === undefined) return;

      if (payload === null) {
        if (k === KEYS.TIMETABLE_DRAFT) {
          if (memGet(k) !== null) {
            memRemove(k);
            changed = true;
          }
          return;
        }
        // Only honor explicit authoritative SSE clearance (never transient/incomplete Firestore null snapshots)
        if (source === 'SSE' && (k === KEYS.TIMETABLE || k === KEYS.HISTORY || k === KEYS.EXAMS || k === KEYS.ABSENCES || k === KEYS.AUDIT_LOGS || k === KEYS.CHAT)) {
          if (memGet(k) !== null) {
            memRemove(k);
            changed = true;
          }
        }
        return;
      }

      if (k === KEYS.TIMETABLE_METADATA) {
        let parsedMeta: any = payload;
        if (typeof payload === 'string') {
          try { parsedMeta = JSON.parse(payload); } catch {}
        }
        if (parsedMeta && typeof parsedMeta.revisionId === 'number') {
          const currentMetaStr = memGet(KEYS.TIMETABLE_METADATA);
          let currentRev = 0;
          if (currentMetaStr) {
            try {
              const parsedCur = JSON.parse(currentMetaStr);
              if (parsedCur && typeof parsedCur.revisionId === 'number') {
                currentRev = parsedCur.revisionId;
              }
            } catch {}
          }
          const isExplicitDraftZero = parsedMeta.revisionId === 0 && parsedMeta.status === 'DRAFT';
          const incomingClearsTimetable = keysData[KEYS.TIMETABLE] === null || (source !== 'FIRESTORE' && keysData[KEYS.TIMETABLE] === undefined && isExplicitDraftZero);
          if (incomingClearsTimetable && memGet(KEYS.TIMETABLE) !== null) {
            memRemove(KEYS.TIMETABLE);
            changed = true;
          }
          if (parsedMeta.revisionId >= currentRev || (isExplicitDraftZero && (!memGet(KEYS.TIMETABLE) || incomingClearsTimetable || source === 'SSE'))) {
            const valStr = JSON.stringify(parsedMeta);
            if (valStr !== currentMetaStr) {
              memSet(k, valStr);
              changed = true;
            }
          }
        }
      } else if (k === KEYS.TIMETABLE) {
        const curMetaStr = memGet(KEYS.TIMETABLE_METADATA);
        let curRev = 0;
        if (curMetaStr) {
          try { curRev = JSON.parse(curMetaStr)?.revisionId || 0; } catch {}
        }

        let incRev = 0;
        if (keysData[KEYS.TIMETABLE_METADATA]) {
          let incMeta = keysData[KEYS.TIMETABLE_METADATA];
          if (typeof incMeta === 'string') {
            try { incMeta = JSON.parse(incMeta); } catch {}
          }
          if (incMeta && typeof incMeta.revisionId === 'number') {
            incRev = incMeta.revisionId;
          }
        }
        if (!incRev && payload && typeof payload === 'object' && typeof (payload as any)._revisionId === 'number') {
          incRev = (payload as any)._revisionId;
        }

        if (incRev > 0 && incRev < curRev) {
          return;
        }

        const currentMemStr = memGet(k);
        let currentClassesCount = 0;
        try {
          const parsed = currentMemStr ? JSON.parse(currentMemStr) : null;
          if (parsed && typeof parsed === 'object') currentClassesCount = Object.keys(parsed).length;
        } catch {}

        let newClassesCount = 0;
        let parsedNew: any = payload;
        try {
          if (typeof payload === 'string') parsedNew = JSON.parse(payload);
          if (parsedNew && typeof parsedNew === 'object') newClassesCount = Object.keys(parsedNew).length;
        } catch {}

        if (newClassesCount > 0 || currentClassesCount === 0) {
          const valStr = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
          if (valStr !== currentMemStr) {
            memSet(k, valStr);
            changed = true;
          }
        }
      } else if (k === KEYS.TIMETABLE_DRAFT || k === KEYS.SETTINGS || k === KEYS.THEME || k === KEYS.JAMB_CONFIG) {
        const valStr = typeof payload === 'string' && k !== KEYS.THEME ? payload : JSON.stringify(payload);
        if (valStr !== memGet(k)) {
          memSet(k, valStr);
          changed = true;
        }
      } else {
        if (k === KEYS.TEACHERS && isPublicProjectionFromApi) {
          return;
        }

        let items: any[] = [];
        if (Array.isArray(payload)) {
          items = payload.filter((i: any) => i !== null && i !== undefined);
        } else if (payload && typeof payload === 'object') {
          items = safeParseArray(JSON.stringify(payload), []);
        }

        if (k === KEYS.TEACHERS) {
          const deletedIds = this.getDeletedTeacherIds();
          const currentTeachers: Teacher[] = safeParseArray(memGet(KEYS.TEACHERS), []);

          items = items
            .filter((it: any) => {
              if (!it || !it.id || deletedIds.includes(it.id)) return false;
              if (it.isTestRecord === true || it.isSyntheticTest === true) return false;
              const id = String(it.id || '').toLowerCase();
              if (id.startsWith('tch_demo_') || id === 't_1793095260406_a8f1a4' || id === 't_1793633708715_af1a80') return false;
              return true;
            })
            .map((it: any) => {
              const localT = currentTeachers.find(lt => lt && lt.id === it.id);
              const merged = { ...it };
              if (localT && !merged.profilePicture && localT.profilePicture) {
                merged.profilePicture = localT.profilePicture;
              }
              if (localT && localT.isCompleted && !merged.isCompleted && (localT.updatedAt || 0) >= (merged.updatedAt || 0)) {
                merged.isCompleted = true;
                if ((!merged.assignedClasses || merged.assignedClasses.length === 0) && localT.assignedClasses?.length) {
                  merged.assignedClasses = localT.assignedClasses;
                }
                if ((!merged.subjectsTaught || merged.subjectsTaught.length === 0) && localT.subjectsTaught?.length) {
                  merged.subjectsTaught = localT.subjectsTaught;
                }
              }
              return merged;
            });
        }

        const BASELINE_PROTECTED_KEYS = new Set<string>([
          KEYS.SUBJECTS,
          KEYS.CLASSES,
          KEYS.ROOMS,
          KEYS.SCHOOLS,
          KEYS.ADMINS
        ]);
        if (BASELINE_PROTECTED_KEYS.has(k) && items.length === 0) {
          const existingArr = safeParseArray(memGet(k), []);
          if (existingArr.length > 0 && source === 'FIRESTORE') {
            return;
          }
        }

        const valStr = JSON.stringify(items);
        if (valStr !== memGet(k)) {
          memSet(k, valStr);
          changed = true;
        }
      }
    });

    return changed;
  }

  public reconnectSSE() {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    try {
      if (this.sseSource) {
        this.sseSource.close();
        this.sseSource = null;
      }
      const token = memGet(KEYS.AUTH_TOKEN);
      const sseUrl = token ? `/api/sync/events?token=${encodeURIComponent(token)}` : '/api/sync/events';
      const evtSource = new EventSource(sseUrl);
      this.sseSource = evtSource;

      evtSource.onopen = () => {
        this.isSseOpen = true;
        this.lastSseActivity = Date.now();
        this.updateConnectionStatus(true, undefined);
      };

      evtSource.addEventListener('ping', () => {
        this.isSseOpen = true;
        this.lastSseActivity = Date.now();
        this.updateConnectionStatus(true, undefined);
      });

      evtSource.addEventListener('init', (e: MessageEvent) => {
        try {
          this.isSseOpen = true;
          this.lastSseActivity = Date.now();
          this.updateConnectionStatus(true, undefined);
          const data = JSON.parse(e.data);
          if (data && data.version && data.keys) {
            this.serverSyncVersion = Math.max(this.serverSyncVersion, data.version);
            const changed = this.applyKeysToStore(data.keys, 'SSE');
            this.markReady();
            if (changed) this.notify(true);
          }
        } catch {}
      });

      evtSource.addEventListener('update', (e: MessageEvent) => {
        try {
          this.isSseOpen = true;
          this.lastSseActivity = Date.now();
          this.updateConnectionStatus(true, undefined);
          const data = JSON.parse(e.data);
          if (data && data.version) {
            this.serverSyncVersion = Math.max(this.serverSyncVersion, data.version);
            let changed = false;
            if (data.changedKeys) {
              changed = this.applyKeysToStore(data.changedKeys, 'SSE');
            } else if (data.keys) {
              changed = this.applyKeysToStore(data.keys, 'SSE');
            } else if (data.key && data.data !== undefined) {
              changed = this.applyKeysToStore({ [data.key]: data.data }, 'SSE');
            }
            if (changed) this.notify(true);
          }
        } catch {}
      });

      evtSource.addEventListener('reset', (e: MessageEvent) => {
        try {
          this.isSseOpen = true;
          this.lastSseActivity = Date.now();
          SYNC_KEYS.forEach(k => memRemove(k));
          const data = e.data ? JSON.parse(e.data) : null;
          if (data && data.keys) {
            this.applyKeysToStore(data.keys, 'SSE');
          }
          this.notify(true);
        } catch {}
      });

      evtSource.onerror = () => {
        if (evtSource.readyState === EventSource.CLOSED) {
          this.isSseOpen = false;
        }
        // Native EventSource handles auto-reconnect
      };
    } catch {}
  }

  private initSSESync() {
    this.reconnectSSE();
  }

  private startFallbackSyncLoop() {
    if (this.syncInterval) clearInterval(this.syncInterval);

    const pollFn = async (forceWhenVisible = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      // Skip redundant HTTP polling while SSE push stream is active & healthy
      if (!forceWhenVisible && this.isSseOpen && Date.now() - this.lastSseActivity < 35000) {
        return;
      }
      try {
        const headers: Record<string, string> = {};
        const token = memGet(KEYS.AUTH_TOKEN);
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const res = await fetch(`/api/sync/state?v=${this.serverSyncVersion}`, { headers });
        if (res.ok) {
          this.updateConnectionStatus(true, undefined);
          const data = await res.json();
          if (data && data.unchanged) {
            return;
          }
          if (data && data.version && data.version > this.serverSyncVersion) {
            this.serverSyncVersion = data.version;
            if (data.keys) {
              const changed = this.applyKeysToStore(data.keys, 'API');
              if (changed) {
                this.notify(true);
              }
            }
          }
        }
      } catch {}
    };

    pollFn(true);
    // Lightweight fallback reconciliation check every 12s (auto-skipped when SSE is active or tab is hidden)
    this.syncInterval = setInterval(() => {
      pollFn(false);
    }, 12000);

    if (typeof document !== 'undefined' && !this.visibilityListenerBound) {
      this.visibilityListenerBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) {
          if (!this.sseSource || this.sseSource.readyState === EventSource.CLOSED) {
            this.reconnectSSE();
          }
          pollFn(true);
        }
      });
    }
  }

  private async pushToServerApi(payloadObj: { key?: string; item_id?: string; data?: any; isDelete?: boolean; updates?: Record<string, any> }): Promise<boolean> {
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const token = memGet(KEYS.AUTH_TOKEN);
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch('/api/sync/update', {
        method: 'POST',
        headers,
        body: JSON.stringify(payloadObj)
      });
      if (res.ok) {
        this.updateConnectionStatus(true, undefined);
        const data = await res.json();
        if (data && data.version) {
          this.serverSyncVersion = Math.max(this.serverSyncVersion, data.version);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  // Direct client Firestore listeners are disabled by firestore.rules; Express API + SSE handle real-time sync.

  onReady(listener: () => void) {
    if (this.ready) listener();
    else this.readyListeners.push(listener);
  }

  subscribe(listener: (showIndicator?: boolean) => void) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  subscribeConnectionStatus(listener: (connected: boolean) => void) {
    this.connectionListeners.push(listener);
    listener(this.isConnected);
    return () => {
      this.connectionListeners = this.connectionListeners.filter(l => l !== listener);
    };
  }

  notify(showIndicator: boolean = true) {
    if (showIndicator) this.pendingNotifyIndicator = true;
    if (this.notifyTimer !== null) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      const indicator = this.pendingNotifyIndicator;
      this.pendingNotifyIndicator = false;
      this.listeners.forEach(l => l(indicator));
    }, 40);
  }

  public async fetchLatestFromApi(forceFull: boolean = false): Promise<boolean> {
    try {
      const hasTimetable = !!memGet(KEYS.TIMETABLE);
      const reqVersion = (forceFull || !hasTimetable) ? 0 : this.serverSyncVersion;
      const headers: Record<string, string> = {};
      const token = memGet(KEYS.AUTH_TOKEN);
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch(`/api/sync/state?v=${reqVersion}`, { headers });
      if (res.ok) {
        this.updateConnectionStatus(true, undefined);
        const data = await res.json();
        if (data && data.unchanged) {
          return true;
        }
        if (data && data.version) {
          this.serverSyncVersion = Math.max(this.serverSyncVersion, data.version);
          if (data.keys) {
            const changed = this.applyKeysToStore(data.keys, 'API');
            this.markReady();
            if (changed) {
              this.notify(true);
            }
          }
        }
        return true;
      }
    } catch {}
    return false;
  }

  async pushItem(key: string, id: string, item: any, skipNotify: boolean = false) {
    if (!skipNotify) this.notify();
    const safeItemForCloud = key === KEYS.TEACHERS ? sanitizeTeacherForFirestore(item) : item;
    const preMutationArr: any[] = safeParseArray(memGet(key), []);
    const nextLocalArr = [...preMutationArr];
    const idx = nextLocalArr.findIndex((i: any) => i && i.id === id);
    if (idx >= 0) nextLocalArr[idx] = item;
    else nextLocalArr.push(item);
    const boundedLocalArr = enforceListRetentionAndBudget(key, nextLocalArr);
    memSet(key, JSON.stringify(boundedLocalArr));

    return this.enqueueKeyOp(key, async () => {
      try {
        const cleanCloudItem = JSON.parse(JSON.stringify(safeItemForCloud));
        const apiOk = await this.pushToServerApi({ key, item_id: id, data: cleanCloudItem });
        if (apiOk) {
          this.lastFirestoreTimestamps[key] = Date.now();
        } else {
          this.logSyncError(`pushItem(${key}, ${id})`, new Error('Server API sync failed'));
        }
      } catch (e) {
        this.logSyncError(`pushItem(${key}, ${id})`, e);
      }
    });
  }

  async deleteItem(key: string, id: string, skipNotify: boolean = false) {
    if (!skipNotify) this.notify();
    const preMutationArr: any[] = safeParseArray(memGet(key), []);
    const nextLocalArr = preMutationArr.filter((i: any) => i && i.id !== id);
    memSet(key, JSON.stringify(nextLocalArr));

    return this.enqueueKeyOp(key, async () => {
      try {
        const apiOk = await this.pushToServerApi({ key, item_id: id, isDelete: true });
        if (apiOk) {
          this.lastFirestoreTimestamps[key] = Date.now();
        } else {
          this.logSyncError(`deleteItem(${key}, ${id})`, new Error('Server API delete failed'));
        }
      } catch (e) {
        this.logSyncError(`deleteItem(${key}, ${id})`, e);
      }
    });
  }

  async pushObject(key: string, obj: any, skipNotify: boolean = false) {
    if (!skipNotify) this.notify();
    return this.enqueueKeyOp(key, async () => {
      try {
        const cleanObj = obj !== undefined && obj !== null && typeof obj === 'object'
          ? JSON.parse(JSON.stringify(obj))
          : obj;
        const apiOk = await this.pushToServerApi({ key, data: cleanObj });
        const now = Date.now();
        this.lastFirestoreTimestamps[key] = now;
        if (!apiOk) {
          this.logSyncError(`pushObject(${key})`, new Error('Server API sync failed'));
        }
      } catch (e) {
        this.logSyncError(`pushObject(${key})`, e);
      }
    });
  }

  async deleteKey(key: string, skipNotify: boolean = false) {
    memRemove(key);
    if (!skipNotify) this.notify();
    return this.enqueueKeyOp(key, async () => {
      try {
        const apiOk = await this.pushToServerApi({ key, isDelete: true });
        if (!apiOk) {
          this.logSyncError(`deleteKey(${key})`, new Error('Server API deleteKey failed'));
        }
      } catch (e) {
        this.logSyncError(`deleteKey(${key})`, e);
      }
    });
  }

  async pushUpdates(updates: Record<string, any>, skipNotify: boolean = false) {
    if (!skipNotify) this.notify();

    // Never transmit passwords inside teacher updates
    const safeUpdates: Record<string, any> = {};
    for (const [k, v] of Object.entries(updates)) {
      if (k.startsWith(`${KEYS.TEACHERS}.`) && v && typeof v === 'object') {
        safeUpdates[k] = sanitizeTeacherForFirestore(v);
      } else if (k === KEYS.TEACHERS && Array.isArray(v)) {
        safeUpdates[k] = v.map(sanitizeTeacherForFirestore);
      } else {
        safeUpdates[k] = v;
      }
    }

    const keysToSync = new Set<string>();
    Object.keys(updates).forEach(pathKey => {
      const dotIdx = pathKey.indexOf('.');
      const rootKey = dotIdx >= 0 ? pathKey.slice(0, dotIdx) : pathKey;
      if (SYNC_KEYS.includes(rootKey)) {
        keysToSync.add(rootKey);
      }
    });

    const primaryQueueKey = keysToSync.size === 1 ? Array.from(keysToSync)[0] : '__bulk_updates__';
    return this.enqueueKeyOp(primaryQueueKey, async () => {
      const apiOk = await this.pushToServerApi({ updates: safeUpdates });
      if (apiOk) {
        const now = Date.now();
        keysToSync.forEach(k => { this.lastFirestoreTimestamps[k] = now; });
      } else {
        this.logSyncError('pushUpdates', new Error('Server API bulk update failed'));
      }
    });
  }

  async resetServer() {
    // Handled authoritatively via /api/sync/reset
  }
}

const cloud = new CloudSync();

// --- TEACHERS GENERATOR ---
export function generateFullFaculty(subjectsList: Subject[] = ALL_SUBJECTS, classesList: Class[] = ALL_CLASSES): Teacher[] {
  return [];
}

export const storage = {
  // --- SUBSCRIPTION & VERSIONING ---
  KEYS,
  getStoreVersion: (): number => globalStoreVersion,
  getKeyVersion: (key: string): number => keyVersions.get(key) || 0,
  subscribe: (listener: (showIndicator?: boolean) => void) => cloud.subscribe(listener),
  subscribeConnectionStatus: (listener: (connected: boolean) => void) => cloud.subscribeConnectionStatus(listener),
  isReady: () => cloud.ready,
  onReady: (listener: () => void) => cloud.onReady(listener),
  forceSync: (): Promise<boolean> => cloud.fetchLatestFromApi(false),
  setFirebaseCustomToken: (customToken: string) => {
    if (customToken) {
      memSet(KEYS.FIREBASE_CUSTOM_TOKEN, customToken);
      if (auth) {
        signInWithCustomToken(auth, customToken).catch(() => {});
      }
    }
  },

  // --- TUTORIALS (Strictly In-Memory Session Flags) ---
  hasSeenTutorial: (): boolean => {
    const data = memGet(KEYS.TUTORIAL_SEEN);
    try { return data ? (JSON.parse(data) === 'true' || data === 'true') : false; } catch { return data === 'true'; }
  },

  setTutorialSeen: () => {
    memSet(KEYS.TUTORIAL_SEEN, JSON.stringify('true'));
    cloud.notify(false);
  },

  hasSeenAppWalkthrough: (): boolean => {
    const data = memGet(KEYS.APP_WALKTHROUGH);
    try { return data ? (JSON.parse(data) === 'true' || data === 'true') : false; } catch { return data === 'true'; }
  },

  setAppWalkthroughSeen: () => {
    memSet(KEYS.APP_WALKTHROUGH, JSON.stringify('true'));
    cloud.notify(false);
  },

  // --- LEVEL HELPERS ---
  normalizeLevel: (val?: string): AcademicLevel => {
    if (!val) return 'JUNIOR';
    const upper = val.toUpperCase();
    if (upper === 'JSS' || upper === 'JUNIOR' || upper.startsWith('JS') || upper.startsWith('JSS_')) return 'JUNIOR';
    return 'SENIOR';
  },

  normalizeSubject: (sub: any): Subject => {
    const level: AcademicLevel = sub.level
      ? (sub.level === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')
      : (sub.category === 'JSS' || sub.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');

    const periodsPerWeek = typeof sub.defaultPeriodCount === 'number' && sub.defaultPeriodCount > 0
      ? sub.defaultPeriodCount
      : (typeof sub.periodsPerWeek === 'number' && sub.periodsPerWeek > 0 ? sub.periodsPerWeek : 3);

    const stream = sub.stream || (level === 'SENIOR' ? getSubjectStream(sub) : 'ALL');

    return {
      id: sub.id,
      name: sub.name,
      code: sub.code || (sub.name ? sub.name.substring(0, 4).toUpperCase() : 'SUBJ'),
      category: level,
      level,
      stream,
      eligibleClassIds: Array.isArray(sub.eligibleClassIds) && sub.eligibleClassIds.length > 0
        ? Array.from(new Set(sub.eligibleClassIds))
        : undefined,
      isCore: !!sub.isCore,
      defaultPeriodCount: periodsPerWeek,
      periodsPerWeek,
      maxPerDay: typeof sub.maxPerDay === 'number' && sub.maxPerDay > 0 ? sub.maxPerDay : (periodsPerWeek >= 4 && sub.isCore ? 2 : 1),
      ...(sub.allowCoTeaching !== undefined ? { allowCoTeaching: Boolean(sub.allowCoTeaching) } : {}),
      ...(typeof sub.maxTeachers === 'number' && sub.maxTeachers > 0 ? { maxTeachers: sub.maxTeachers } : {}),
      preferredTeacherId: sub.preferredTeacherId,
      assignedTeacherIds: Array.isArray(sub.assignedTeacherIds) ? sub.assignedTeacherIds : [],
      color: sub.color
    };
  },

  normalizeClass: (cls: any): Class => {
    const level: AcademicLevel = cls.level
      ? (cls.level === 'JUNIOR' ? 'JUNIOR' : 'SENIOR')
      : (cls.category === 'JSS' || cls.category === 'JUNIOR' ? 'JUNIOR' : 'SENIOR');

    const stream = cls.stream || (level === 'SENIOR' ? getClassStream(cls) : 'GENERAL');

    return {
      id: cls.id,
      name: cls.name,
      category: level,
      level,
      stream,
      eligibleSubjectIds: Array.isArray(cls.eligibleSubjectIds) && cls.eligibleSubjectIds.length > 0
        ? Array.from(new Set(cls.eligibleSubjectIds))
        : undefined,
      gradeLevel: cls.gradeLevel,
      assignedTeacherId: cls.assignedTeacherId,
      roomNumber: cls.roomNumber
    };
  },

  // --- CLASSES ---
  getClasses: (): Class[] => {
    const sig = getKeySig(KEYS.CLASSES);
    const cached = parsedCache.get(KEYS.CLASSES);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const data = memGet(KEYS.CLASSES);
    const rawClasses = safeParseArray<any>(data, []);
    let result: Class[];
    if (data !== null) {
      result = rawClasses.map(c => storage.normalizeClass(c));
    } else {
      result = ALL_CLASSES.map(c => storage.normalizeClass(c));
    }
    parsedCache.set(KEYS.CLASSES, { sig: getKeySig(KEYS.CLASSES), value: result });
    return [...result];
  },
  getClassesByLevel: (level: AcademicLevel): Class[] => {
    return storage.getClasses().filter(c => c.level === level);
  },
  saveClass: (cls: Class) => {
    const normalized = storage.normalizeClass(cls);
    const classes = storage.getClasses();
    const idx = classes.findIndex(c => c.id === normalized.id);
    if (idx >= 0) classes[idx] = normalized;
    else classes.push(normalized);
    memSet(KEYS.CLASSES, JSON.stringify(classes));
    cloud.pushItem(KEYS.CLASSES, normalized.id, {
      ...normalized,
      eligibleSubjectIds: normalized.eligibleSubjectIds ?? []
    });
  },
  deleteClass: (id: string) => {
    const classes = storage.getClasses();
    const updated = classes.filter(c => c.id !== id);
    memSet(KEYS.CLASSES, JSON.stringify(updated));
    cloud.deleteItem(KEYS.CLASSES, id);
  },

  // --- SUBJECTS ---
  getSubjects: (): Subject[] => {
    const currentSchool = storage.getCurrentSchool();
    const isOta = !currentSchool || currentSchool.isOta || currentSchool.code === 'OTA' || currentSchool.id === 'ota_total_academy';
    const sig = `${getKeySig(KEYS.SUBJECTS)}:${isOta ? 1 : 0}`;
    const cached = parsedCache.get(KEYS.SUBJECTS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }

    const data = memGet(KEYS.SUBJECTS);
    const rawSubjects = safeParseArray<any>(data, []);
    let result: Subject[];

    if (data !== null) {
      const normalized = rawSubjects
        .filter(s => s && (s.id || s.name))
        .filter(s => s.id !== 'eco_sci' && s.id !== 'yor_sci')
        .map(s => storage.normalizeSubject(s));

      if (isOta) {
        result = normalized.filter(s => {
          const code = (s.code || s.id || s.name || '').toUpperCase();
          const name = (s.name || '').toUpperCase();
          return !(code.startsWith('GEOG') || code.startsWith('GEO') || name.includes('GEOGRAPHY'));
        });
      } else {
        result = normalized;
      }
    } else {
      result = ALL_SUBJECTS.map(s => storage.normalizeSubject(s));
    }

    parsedCache.set(KEYS.SUBJECTS, { sig: `${getKeySig(KEYS.SUBJECTS)}:${isOta ? 1 : 0}`, value: result });
    return [...result];
  },
  getSubjectsByLevel: (level: AcademicLevel): Subject[] => {
    return storage.getSubjects().filter(s => s.level === level);
  },
  saveSubject: (sub: Subject) => {
    const normalized = storage.normalizeSubject(sub);
    const subjects = storage.getSubjects();
    const idx = subjects.findIndex(s => s.id === normalized.id);
    if (idx >= 0) subjects[idx] = normalized;
    else subjects.push(normalized);
    memSet(KEYS.SUBJECTS, JSON.stringify(subjects));
    cloud.pushItem(KEYS.SUBJECTS, normalized.id, {
      ...normalized,
      eligibleClassIds: normalized.eligibleClassIds ?? []
    });
  },
  saveSubjects: (subsToUpdate: Subject[]) => {
    if (!Array.isArray(subsToUpdate) || subsToUpdate.length === 0) return;
    const subjects = storage.getSubjects();
    const updates: Record<string, any> = {};
    for (const sub of subsToUpdate) {
      const normalized = storage.normalizeSubject(sub);
      const idx = subjects.findIndex(s => s.id === normalized.id);
      if (idx >= 0) subjects[idx] = normalized;
      else subjects.push(normalized);
      updates[`${KEYS.SUBJECTS}.${normalized.id}`] = {
        ...normalized,
        eligibleClassIds: normalized.eligibleClassIds ?? []
      };
    }
    memSet(KEYS.SUBJECTS, JSON.stringify(subjects));
    cloud.pushUpdates(updates);
  },
  deleteSubject: (id: string) => {
    const subjects = storage.getSubjects();
    const updated = subjects.filter(s => s.id !== id);
    memSet(KEYS.SUBJECTS, JSON.stringify(updated));
    cloud.deleteItem(KEYS.SUBJECTS, id);
  },

  // --- TIMETABLE SLOT BUDGET CALCULATOR ---
  calculateSlotBudget: (level: AcademicLevel, customTotalSlots?: number): SlotBudgetInfo => {
    const totalSlots = customTotalSlots || 38; // Standard OTA Mon-Fri 38 instructional slots (8 periods/day minus 2 Friday worship slots)

    const subjects = storage.getSubjects().filter(s => s.level === level);
    const assignedSlots = subjects.reduce((sum, s) => sum + (s.defaultPeriodCount || s.periodsPerWeek || 0), 0);
    const remainingSlots = totalSlots - assignedSlots;

    return {
      level,
      totalSlots,
      assignedSlots,
      remainingSlots,
      isOverallocated: remainingSlots < 0,
      isBalanced: remainingSlots >= 0 && remainingSlots <= 2,
      subjectsCount: subjects.length
    };
  },

  getDeletedTeacherIds: (): string[] => {
    const now = Date.now();
    for (const [id, ts] of recentDeletedTeacherTombstones.entries()) {
      if (now - ts > 30000) recentDeletedTeacherTombstones.delete(id);
    }
    return Array.from(recentDeletedTeacherTombstones.keys());
  },

  scrubTeacherFromLocalTimetable: (teacherId: string) => {
    const data = memGet(KEYS.TIMETABLE);
    if (!data) return;
    try {
      const timetable = JSON.parse(data);
      if (timetable && typeof timetable === 'object') {
        let changed = false;
        for (const classId in timetable) {
          const days = timetable[classId];
          if (!days || typeof days !== 'object') continue;
          for (const day in days) {
            const periods = days[day];
            if (!periods || typeof periods !== 'object') continue;
            for (const period in periods) {
              const cell = periods[period];
              if (cell) {
                if (cell.teacherId === teacherId) {
                  cell.teacherId = '';
                  cell.teacherName = 'Unassigned';
                  changed = true;
                }
                if (Array.isArray(cell.teacherIds) && cell.teacherIds.includes(teacherId)) {
                  cell.teacherIds = cell.teacherIds.filter((tid: string) => tid !== teacherId);
                  changed = true;
                }
              }
            }
          }
        }
        if (changed) {
          memSet(KEYS.TIMETABLE, JSON.stringify(timetable));
        }
      }
    } catch {}
  },

  sanitizeTimetableGrid: (grid: TimetableGrid): TimetableGrid => {
    if (!grid || typeof grid !== 'object') return grid;
    const bcSubjectKeywords = ['ECONOMICS', 'YORUBA', 'COMMERCE', 'ACCOUNTING', 'BOOK KEEPING', 'STORE MANAGEMENT', 'LITERATURE', 'GOVERNMENT'];
    const sanitized = JSON.parse(JSON.stringify(grid));

    for (const classId in sanitized) {
      const isScienceClass = /SS\d+A\d*/i.test(classId);
      if (!isScienceClass) continue;

      const days = sanitized[classId];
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
          }
        }
      }
    }
    return sanitized;
  },

  // --- TEACHERS ---
  getTeachers: (): Teacher[] => {
    const deletedIds = storage.getDeletedTeacherIds();
    const sig = `${getKeySig(KEYS.TEACHERS)}:${deletedIds.join(',')}`;
    const cached = parsedCache.get(KEYS.TEACHERS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }

    const data = memGet(KEYS.TEACHERS);
    let teachers: Teacher[] = safeParseArray<Teacher>(data, []);
    if (!teachers) teachers = [];

    teachers = teachers
      .filter(t => {
        if (!t || !t.id || deletedIds.includes(t.id)) return false;
        if (t.isTestRecord === true || t.isSyntheticTest === true) return false;
        const id = String(t.id || '').toLowerCase();
        if (id.startsWith('tch_demo_') || id === 't_1793095260406_a8f1a4' || id === 't_1793633708715_af1a80') return false;
        return true;
      })
      .map(t => {
        if (t && t.isApproved === undefined && t.approvalStatus === undefined) {
          return {
            ...t,
            isApproved: true,
            approvalStatus: 'APPROVED' as const,
            schoolId: t.schoolId || 'ota_total_academy'
          };
        }
        return t;
      });

    parsedCache.set(KEYS.TEACHERS, { sig, value: teachers });
    return [...teachers];
  },

  getTeacherProfilePicture: (id: string): string | undefined => {
    if (!id) return undefined;
    const ver = keyVersions.get(KEYS.TEACHERS) || 0;
    if (!teacherPictureMapCache || teacherPictureMapCache.version !== ver) {
      const teachers = storage.getTeachers();
      const map = new Map<string, string | undefined>();
      for (const t of teachers) {
        if (t?.id) map.set(t.id, t.profilePicture);
      }
      teacherPictureMapCache = { version: ver, map };
    }
    return teacherPictureMapCache.map.get(id);
  },

  mergeTeacherInMemory: (teacher: Teacher) => {
    if (!teacher || !teacher.id) return;
    recentDeletedTeacherTombstones.delete(teacher.id);
    const teachers = storage.getTeachers();
    const idx = teachers.findIndex(t => t.id === teacher.id);
    if (idx >= 0) teachers[idx] = { ...teachers[idx], ...teacher };
    else teachers.push(teacher);
    memSet(KEYS.TEACHERS, JSON.stringify(teachers));
    cloud.notify(false);
  },

  applyTeacherApprovalResultInMemory: (teacherId: string, action: 'APPROVE' | 'REJECT' | 'DELETE', updatedTeacher?: Teacher | null) => {
    const teachers = storage.getTeachers();
    if (action === 'DELETE') {
      recentDeletedTeacherTombstones.set(teacherId, Date.now());
      const next = teachers.filter(t => t.id !== teacherId);
      memSet(KEYS.TEACHERS, JSON.stringify(next));
      storage.scrubTeacherFromLocalTimetable(teacherId);
    } else if (updatedTeacher) {
      const idx = teachers.findIndex(t => t.id === teacherId);
      if (idx >= 0) teachers[idx] = { ...teachers[idx], ...updatedTeacher };
      else teachers.push(updatedTeacher);
      memSet(KEYS.TEACHERS, JSON.stringify(teachers));
    }
    cloud.notify(false);
  },

  saveTeacher: (teacher: Teacher): Promise<void> => {
    const teachers = storage.getTeachers();
    const formatted: Teacher = {
      ...teacher,
      updatedAt: Date.now(),
    };
    delete (formatted as any).password;
    const index = teachers.findIndex(t => t.id === formatted.id);
    if (index >= 0) teachers[index] = { ...teachers[index], ...formatted };
    else teachers.push(formatted);

    memSet(KEYS.TEACHERS, JSON.stringify(teachers));
    const syncPromise = cloud.pushItem(KEYS.TEACHERS, formatted.id, formatted);

    if (formatted.id && typeof window !== 'undefined') {
      const token = memGet(KEYS.AUTH_TOKEN);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;

      fetch(`/api/teachers/${formatted.id}/profile`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: formatted.name,
          profilePicture: formatted.profilePicture,
          bio: formatted.bio,
          contactEmail: formatted.contactEmail,
          contactPhone: formatted.contactPhone,
          isCompleted: formatted.isCompleted,
          assignedClasses: formatted.assignedClasses,
          subjectsTaught: formatted.subjectsTaught,
          classSubjects: formatted.classSubjects,
          availability: formatted.availability,
          uiTheme: formatted.uiTheme
        })
      })
        .then(async (res) => {
          if (!res.ok) return;
          const result = await res.json().catch(() => null);
          if (!result || !result.success) return;
          let dirty = false;
          if (result.timetable && typeof result.timetable === 'object') {
            memSet(KEYS.TIMETABLE, JSON.stringify(result.timetable));
            dirty = true;
          }
          if (result.draftTimetable && typeof result.draftTimetable === 'object') {
            memSet(KEYS.TIMETABLE_DRAFT, JSON.stringify(result.draftTimetable));
            dirty = true;
          }
          if (result.version) {
            cloud.serverSyncVersion = Math.max(cloud.serverSyncVersion, result.version);
          }
          if (dirty) {
            cloud.notify(true);
          }
        })
        .catch(() => {});
    }
    return syncPromise;
  },

  replaceAllTeachers: (teachersList: Teacher[]) => {
    const clean = teachersList.map(sanitizeTeacherForFirestore);
    memSet(KEYS.TEACHERS, JSON.stringify(clean));
    cloud.pushObject(KEYS.TEACHERS, clean);
  },

  clearAllTeachers: () => {
    const teachers = storage.getTeachers();
    teachers.forEach(t => {
      if (t.id) {
        recentDeletedTeacherTombstones.set(t.id, Date.now());
        storage.scrubTeacherFromLocalTimetable(t.id);
      }
    });
    memSet(KEYS.TEACHERS, JSON.stringify([]));
    cloud.pushObject(KEYS.TEACHERS, []);
    if (typeof window !== 'undefined') {
      const token = memGet(KEYS.AUTH_TOKEN);
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      fetch('/api/teachers/clear-all', { method: 'POST', headers }).catch(() => {});
    }
    cloud.notify(true);
  },

  saveTeachers: (newTeachers: Teacher[]) => {
    if (newTeachers.length === 0) {
      storage.clearAllTeachers();
      return;
    }
    const teachers = storage.getTeachers();
    const updates: Record<string, any> = {};

    newTeachers.forEach(teacher => {
      const clean = sanitizeTeacherForFirestore(teacher);
      const index = teachers.findIndex(t => t.id === clean.id);
      if (index >= 0) teachers[index] = clean;
      else teachers.push(clean);
      updates[`${KEYS.TEACHERS}.${clean.id}`] = clean;
    });

    memSet(KEYS.TEACHERS, JSON.stringify(teachers));
    cloud.pushUpdates(updates);
  },

  deleteTeacher: (id: string) => {
    recentDeletedTeacherTombstones.set(id, Date.now());
    const teachers = storage.getTeachers();
    const updated = teachers.filter(t => t.id !== id);
    memSet(KEYS.TEACHERS, JSON.stringify(updated));
    storage.scrubTeacherFromLocalTimetable(id);
    if (typeof window !== 'undefined') {
      const token = memGet(KEYS.AUTH_TOKEN);
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      fetch(`/api/teachers/${id}`, { method: 'DELETE', headers }).catch(() => {});
    }
    cloud.deleteItem(KEYS.TEACHERS, id);
  },

  updateTeacherPassword: async (id: string, newPass: string): Promise<{ ok: boolean; error?: string }> => {
    if (!id || typeof newPass !== 'string' || newPass.length < 4) {
      return { ok: false, error: 'New password must be at least 4 characters long.' };
    }
    try {
      const token = memGet(KEYS.AUTH_TOKEN);
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          id,
          teacherId: id,
          role: 'TEACHER',
          newPassword: newPass
        })
      });
      let data: any = null;
      try { data = await res.json(); } catch {}
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Could not update teacher password.' };
      }
      const teachers = storage.getTeachers();
      const index = teachers.findIndex(t => t.id === id);
      if (index !== -1) {
        teachers[index] = {
          ...teachers[index],
          mustChangePassword: false,
          updatedAt: Date.now(),
        };
        delete (teachers[index] as any).password;
        memSet(KEYS.TEACHERS, JSON.stringify(teachers));
      }
      cloud.notify(false);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error while updating password.' };
    }
  },

  updateTeacherJambSubjects: async (
    teacherId: string,
    jambSubjectIds: string[]
  ): Promise<{
    ok: boolean;
    error?: string;
    skippedConflicts?: Array<{ assignmentId: string; jambSubjectId: string; day: number; period: number; reason: string }>;
  }> => {
    if (!teacherId) {
      return { ok: false, error: 'Teacher ID is required.' };
    }
    const cleanIds = Array.from(new Set((jambSubjectIds || []).filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map(id => id.trim())));
    try {
      const token = memGet(KEYS.AUTH_TOKEN);
      const res = await fetch(`/api/teachers/${encodeURIComponent(teacherId)}/jamb-subjects`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ jambSubjectIds: cleanIds })
      });
      let data: any = null;
      try { data = await res.json(); } catch {}
      if (!res.ok || !data?.success) {
        return { ok: false, error: data?.error || 'Could not save JAMB subject selection.' };
      }
      if (Array.isArray(data.jambSubjects)) {
        const normalizedSubjects = data.jambSubjects
          .map((s: any) => normalizeJambSubject(s))
          .filter((s: any): s is JambSubject => Boolean(s));
        memSet(KEYS.JAMB_SUBJECTS, JSON.stringify(normalizedSubjects));
      }
      if (Array.isArray(data.jambAssignments)) {
        const normalizedAssignments = data.jambAssignments
          .map((a: any) => normalizeJambAssignment(a))
          .filter((a: any): a is JambAssignment => Boolean(a));
        memSet(KEYS.JAMB_ASSIGNMENTS, JSON.stringify(normalizedAssignments));
      }
      const teachers = storage.getTeachers();
      const idx = teachers.findIndex(t => t.id === teacherId);
      if (idx !== -1) {
        teachers[idx] = {
          ...teachers[idx],
          jambSubjectIds: Array.isArray(data.jambSubjectIds) ? data.jambSubjectIds : cleanIds,
          updatedAt: Date.now(),
        };
        memSet(KEYS.TEACHERS, JSON.stringify(teachers));
      }
      cloud.notify(false);
      return {
        ok: true,
        skippedConflicts: Array.isArray(data.skippedConflicts) ? data.skippedConflicts : [],
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error while saving JAMB subjects.' };
    }
  },

  updateTeacherPresence: (id: string) => {
    const teachers = storage.getTeachers();
    const idx = teachers.findIndex(t => t.id === id);
    if (idx !== -1) {
      const now = Date.now();
      if (!teachers[idx].lastActive || now - teachers[idx].lastActive > 5 * 60 * 1000) {
        teachers[idx] = { ...teachers[idx], lastActive: now };
        memSet(KEYS.TEACHERS, JSON.stringify(teachers));
        cloud.pushItem(KEYS.TEACHERS, id, sanitizeTeacherForFirestore(teachers[idx]), true);
      }
    }
  },

  // --- ADMINS ---
  getAdmins: (): AdminUser[] => {
    const sig = getKeySig(KEYS.ADMINS);
    const cached = parsedCache.get(KEYS.ADMINS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const data = memGet(KEYS.ADMINS);
    const result = safeParseArray<AdminUser>(data, []);
    parsedCache.set(KEYS.ADMINS, { sig, value: result });
    return [...result];
  },

  saveAdmin: (admin: AdminUser) => {
    const admins = storage.getAdmins();
    const formatted = {
      ...admin,
      password: admin.password ? (/^\$2[aby]\$/.test(admin.password) ? admin.password : bcrypt.hashSync(admin.password, 10)) : ''
    };
    const idx = admins.findIndex(a => a.id === formatted.id);
    if (idx >= 0) admins[idx] = formatted;
    else admins.push(formatted);
    memSet(KEYS.ADMINS, JSON.stringify(admins));
    cloud.pushItem(KEYS.ADMINS, formatted.id, formatted);
  },

  changeAdminPassword: async (adminId: string, newPass: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const admins = storage.getAdmins();
      const idx = admins.findIndex(a => a.id === adminId);
      if (idx === -1) {
        return { success: false, error: 'Administrator account not found.' };
      }
      if (!newPass || newPass.trim().length < 8) {
        return { success: false, error: 'Security requirement: New password must be at least 8 characters long.' };
      }
      if (newPass.trim() === 'admin123' || newPass.trim() === 'admin') {
        return { success: false, error: 'Security violation: You cannot reuse the default password.' };
      }

      const token = memGet(KEYS.AUTH_TOKEN);
      const res = await fetch('/api/auth/change-admin-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ adminId, newPassword: newPass.trim() })
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        return { success: false, error: errData.error || 'Failed to update password on server.' };
      }

      admins[idx] = { ...admins[idx], mustChangePassword: false };
      memSet(KEYS.ADMINS, JSON.stringify(admins));

      storage.addAuditLog({
        actorName: admins[idx].name || 'Administrator',
        actorRole: 'ADMIN',
        action: 'ADMIN_PASSWORD_HARDENED',
        details: 'Default administrator credentials replaced with cryptographically secure password.'
      });

      cloud.notify();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to update password.' };
    }
  },

  updateAdmin: (id: string, updates: Partial<AdminUser>) => {
    const admins = storage.getAdmins();
    const idx = admins.findIndex(a => a.id === id);
    if (idx !== -1) {
      const formattedUpdates = { ...updates };
      if (formattedUpdates.password && !/^\$2[aby]\$/.test(formattedUpdates.password)) {
        formattedUpdates.password = bcrypt.hashSync(formattedUpdates.password, 10);
      }
      admins[idx] = { ...admins[idx], ...formattedUpdates };
      memSet(KEYS.ADMINS, JSON.stringify(admins));
      cloud.pushItem(KEYS.ADMINS, id, admins[idx]);
    }
  },

  updateAdminPresence: (id: string) => {
    const admins = storage.getAdmins();
    const idx = admins.findIndex(a => a.id === id);
    if (idx !== -1) {
      const now = Date.now();
      if (!admins[idx].lastActive || now - admins[idx].lastActive > 5 * 60 * 1000) {
        const safeAdmin = { ...admins[idx], lastActive: now };
        delete (safeAdmin as any).password;
        delete (safeAdmin as any).recoveryCode;
        delete (safeAdmin as any).calendarToken;
        admins[idx] = safeAdmin;
        memSet(KEYS.ADMINS, JSON.stringify(admins));
        cloud.pushItem(KEYS.ADMINS, id, safeAdmin, true);
      }
    }
  },

  deleteAdmin: (id: string) => {
    const admins = storage.getAdmins();
    const updated = admins.filter(a => a.id !== id);
    memSet(KEYS.ADMINS, JSON.stringify(updated));
    cloud.deleteItem(KEYS.ADMINS, id);
  },

  // --- TIMETABLE & DRAFT MANAGEMENT ---
  getTimetableMetadata: (): TimetableMetadata => {
    const hasPublished = !!memGet(KEYS.TIMETABLE);
    const sig = `${getKeySig(KEYS.TIMETABLE_METADATA)}:${hasPublished ? 1 : 0}`;
    const cached = parsedCache.get(KEYS.TIMETABLE_METADATA);
    if (cached && cached.sig === sig) {
      return { ...cached.value };
    }

    const raw = memGet(KEYS.TIMETABLE_METADATA);
    let result: TimetableMetadata | null = null;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.revisionId === 'number') {
          result = parsed;
        }
      } catch {}
    }
    if (!result) {
      result = !hasPublished
        ? {
            revisionId: 0,
            publishedAt: 0,
            publishedBy: '',
            status: 'DRAFT'
          }
        : {
            revisionId: 1,
            publishedAt: Date.now(),
            publishedBy: 'System',
            status: 'PUBLISHED'
          };
    }
    parsedCache.set(KEYS.TIMETABLE_METADATA, { sig, value: result });
    return { ...result };
  },

  getTimetable: (): TimetableGrid | null => {
    const sig = getKeySig(KEYS.TIMETABLE);
    const cached = parsedCache.get(KEYS.TIMETABLE);
    if (cached && cached.sig === sig) {
      return cached.value;
    }
    const data = memGet(KEYS.TIMETABLE);
    let result: TimetableGrid | null = null;
    if (data) {
      try {
        const parsed = JSON.parse(data);
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          result = parsed;
        }
      } catch {}
    }
    parsedCache.set(KEYS.TIMETABLE, { sig, value: result });
    return result;
  },

  recoverCanonicalTimetable: async (): Promise<TimetableGrid | null> => {
    try {
      const res = await fetch('/api/public/timetable');
      if (res.ok) {
        const data = await res.json();
        if (data && data.timetable && Object.keys(data.timetable).length > 0) {
          memSet(KEYS.TIMETABLE, JSON.stringify(data.timetable));
          if (data.metadata) {
            memSet(KEYS.TIMETABLE_METADATA, JSON.stringify(data.metadata));
          }
          if (data.jambConfig) {
            memSet(KEYS.JAMB_CONFIG, JSON.stringify(data.jambConfig));
          }
          if (Array.isArray(data.jambSubjects)) {
            memSet(KEYS.JAMB_SUBJECTS, JSON.stringify(data.jambSubjects));
          }
          if (Array.isArray(data.jambAssignments)) {
            memSet(KEYS.JAMB_ASSIGNMENTS, JSON.stringify(data.jambAssignments));
          }
          cloud.notify(true);
          return data.timetable;
        }
      }
    } catch {}
    return null;
  },

  getDraftTimetable: (): TimetableGrid | null => {
    const sig = getKeySig(KEYS.TIMETABLE_DRAFT);
    const cached = parsedCache.get(KEYS.TIMETABLE_DRAFT);
    if (cached && cached.sig === sig) {
      return cached.value;
    }
    const data = memGet(KEYS.TIMETABLE_DRAFT);
    let result: TimetableGrid | null = null;
    if (data) {
      try {
        const parsed = JSON.parse(data);
        if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
          result = parsed;
        }
      } catch {}
    }
    parsedCache.set(KEYS.TIMETABLE_DRAFT, { sig, value: result });
    return result;
  },

  hasUnpublishedDraft: (): boolean => {
    const draft = storage.getDraftTimetable();
    return !!draft && Object.keys(draft).length > 0;
  },

  saveDraftTimetable: (grid: TimetableGrid) => {
    const sanitizedGrid = storage.sanitizeTimetableGrid(grid);
    memSet(KEYS.TIMETABLE_DRAFT, JSON.stringify(sanitizedGrid));
    cloud.pushObject(KEYS.TIMETABLE_DRAFT, sanitizedGrid);
    cloud.notify(false);
  },

  discardDraftTimetable: () => {
    cloud.deleteKey(KEYS.TIMETABLE_DRAFT, true);
    cloud.notify(false);
  },

  publishTimetable: async (grid: TimetableGrid, user: string = 'System', baseRevisionId?: number, force: boolean = false): Promise<TimetableMetadata> => {
    const sanitizedGrid = storage.sanitizeTimetableGrid(grid);
    const token = storage.getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const currentMeta = storage.getTimetableMetadata();
    const revisionToSubmit = typeof baseRevisionId === 'number' ? baseRevisionId : (currentMeta?.revisionId ?? 0);

    const res = await fetch('/api/timetable/publish', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        timetable: sanitizedGrid,
        baseRevisionId: revisionToSubmit,
        publisher: user,
        force
      })
    });

    if (!res.ok) {
      let errMsg = 'Failed to publish timetable on server';
      let errData: any = null;
      try {
        errData = await res.json();
        if (errData && errData.error) errMsg = errData.error;
      } catch {}

      if (res.status === 409 || errMsg.includes('Conflict')) {
        const rev = (errData && typeof errData.currentRevisionId === 'number')
          ? errData.currentRevisionId
          : (typeof currentMeta?.revisionId === 'number' ? currentMeta.revisionId + 1 : 1);
        const syncedMeta: TimetableMetadata = {
          revisionId: rev,
          publishedAt: Date.now(),
          publishedBy: 'System',
          status: 'PUBLISHED'
        };
        memSet(KEYS.TIMETABLE_METADATA, JSON.stringify(syncedMeta));
      }

      const error: any = new Error(errMsg);
      error.status = res.status === 409 || errMsg.includes('Conflict') ? 409 : res.status;
      error.currentRevisionId = errData?.currentRevisionId;
      throw error;
    }

    const result = await res.json();
    const canonicalMeta: TimetableMetadata = result.metadata || {
      revisionId: result.revisionId,
      publishedAt: Date.now(),
      publishedBy: user,
      status: 'PUBLISHED'
    };
    const canonicalTimetable = result.timetable || sanitizedGrid;

    memSet(KEYS.TIMETABLE, JSON.stringify(canonicalTimetable));
    memSet(KEYS.TIMETABLE_METADATA, JSON.stringify(canonicalMeta));
    memRemove(KEYS.TIMETABLE_DRAFT);

    if (result.version) {
      cloud.serverSyncVersion = Math.max(cloud.serverSyncVersion, result.version);
    }

    const now = Date.now();
    cloud.lastFirestoreTimestamps[KEYS.TIMETABLE] = now;
    cloud.lastFirestoreTimestamps[KEYS.TIMETABLE_METADATA] = now;

    cloud.notify(false);
    return canonicalMeta;
  },

  saveTimetable: (grid: TimetableGrid, user: string = 'System', baseRevisionId?: number, force: boolean = false) => {
    return storage.publishTimetable(grid, user, baseRevisionId, force);
  },

  saveLessonNote: async (classId: string, day: number, period: number, note: string, link: string) => {
    const previousRawGrid = memGet(KEYS.TIMETABLE);
    const currentGrid = storage.getTimetable();
    if (currentGrid && currentGrid[classId]?.[day]?.[period]) {
      const nextGrid: TimetableGrid = {
        ...currentGrid,
        [classId]: {
          ...currentGrid[classId],
          [day]: {
            ...currentGrid[classId][day],
            [period]: {
              ...currentGrid[classId][day][period],
              lessonNote: note,
              lessonLink: link
            }
          }
        }
      };
      memSet(KEYS.TIMETABLE, JSON.stringify(nextGrid));
      cloud.notify(false);
    }
    const token = storage.getAuthToken();
    if (!token) {
      if (previousRawGrid !== null) memSet(KEYS.TIMETABLE, previousRawGrid);
      throw new Error('Authentication required to save lesson notes.');
    }
    const res = await fetch('/api/timetable/lesson-note', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ classId, day, period, note, link })
    });
    if (!res.ok) {
      if (previousRawGrid !== null) {
        memSet(KEYS.TIMETABLE, previousRawGrid);
        cloud.notify(false);
      }
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody?.error || 'Failed to persist lesson note to server.');
    }
  },

  // --- SESSIONS & AUTH (Strictly In-Memory) ---
  setAuthToken: (token: string | null) => {
    if (token) memSet(KEYS.AUTH_TOKEN, token);
    else memRemove(KEYS.AUTH_TOKEN);
    cloud.reconnectSSE();
    cloud.fetchLatestFromApi(true).catch(() => {});
  },

  getAuthToken: (): string | null => {
    return memGet(KEYS.AUTH_TOKEN);
  },

  setAdminSession: (adminId: string | null) => {
    const current = memGet(KEYS.ADMIN_SESSION);
    if (current === adminId) return;
    if (adminId) memSet(KEYS.ADMIN_SESSION, adminId);
    else memRemove(KEYS.ADMIN_SESSION);
  },

  isAdminLoggedIn: (): boolean => {
    return !!memGet(KEYS.ADMIN_SESSION);
  },

  getLoggedInAdminId: (): string | null => {
    return memGet(KEYS.ADMIN_SESSION);
  },

  setTeacherSession: (teacherId: string | null) => {
    const current = memGet(KEYS.TEACHER_SESSION);
    if (current === teacherId) return;
    if (teacherId) memSet(KEYS.TEACHER_SESSION, teacherId);
    else memRemove(KEYS.TEACHER_SESSION);
  },

  getLoggedInTeacherId: (): string | null => {
    return memGet(KEYS.TEACHER_SESSION);
  },

  // --- HISTORY ---
  getHistory: (): HistoryEntry[] => {
    const sig = getKeySig(KEYS.HISTORY);
    const cached = parsedCache.get(KEYS.HISTORY);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<HistoryEntry>(memGet(KEYS.HISTORY), []);
    parsedCache.set(KEYS.HISTORY, { sig, value: result });
    return [...result];
  },
  addHistory: (entry: HistoryEntry) => {
    const combined = enforceListRetentionAndBudget(KEYS.HISTORY, [...storage.getHistory(), entry]);
    memSet(KEYS.HISTORY, JSON.stringify(combined));
    cloud.pushItem(KEYS.HISTORY, entry.id, entry);
  },
  restoreTimetable: async (snapshot: TimetableGrid): Promise<boolean> => {
    const current = storage.getTimetable();
    await storage.publishTimetable(snapshot, 'Admin (Restore)', undefined, true);
    if (current) {
      const newHistory: HistoryEntry = {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        action: 'Restored Backup',
        user: 'Admin',
        snapshot: current
      };
      storage.addHistory(newHistory);
    }

    storage.addNotification({
      recipientId: 'ALL',
      title: 'Timetable Rolled Back',
      message: 'The timetable has been restored to a previous version by Admin.',
      details: 'Any recent changes might have been reverted. Please review your schedule.',
      type: 'ALERT',
      category: 'TIMETABLE'
    });
    return true;
  },

  // --- REQUESTS ---
  getRequests: (): SwapRequest[] => {
    const sig = getKeySig(KEYS.REQUESTS);
    const cached = parsedCache.get(KEYS.REQUESTS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<SwapRequest>(memGet(KEYS.REQUESTS), []);
    parsedCache.set(KEYS.REQUESTS, { sig, value: result });
    return [...result];
  },
  addRequest: (req: SwapRequest) => {
    const reqs = enforceListRetentionAndBudget(KEYS.REQUESTS, [...storage.getRequests(), req]);
    memSet(KEYS.REQUESTS, JSON.stringify(reqs));
    cloud.pushItem(KEYS.REQUESTS, req.id, req);

    storage.addNotification({
      recipientId: 'ADMIN',
      title: 'New Request Received',
      message: `${req.teacherName} submitted a ${req.type} request.`,
      details: req.details,
      type: 'INFO',
      category: 'REQUEST'
    });
  },
  updateRequest: (req: SwapRequest, onAsyncError?: (msg: string) => void): { applied: boolean; error?: string } => {
    const reqs = storage.getRequests();
    const idx = reqs.findIndex(r => r.id === req.id);
    if (idx !== -1) {
      const previousRequest = reqs[idx];
      if (req.status === 'APPROVED' && req.type === 'AUTOMATED_SWAP' && req.requestData) {
        const grid = storage.getTimetable();
        const swapValidation = validateAutomatedSwap(
          grid,
          req.requestData,
          storage.getClasses(),
          storage.getTeachers(),
          storage.getSubjects()
        );
        if (!swapValidation.valid) {
          return { applied: false, error: swapValidation.error || 'Swap blocked due to timetable clash.' };
        }
      }

      reqs[idx] = req;
      memSet(KEYS.REQUESTS, JSON.stringify(reqs));
      cloud.pushItem(KEYS.REQUESTS, req.id, req);

      if (req.status === 'APPROVED' && req.type === 'AUTOMATED_SWAP' && req.requestData) {
        const sourceGrid = storage.getTimetable();
        if (sourceGrid) {
          const data = req.requestData;
          const targetCell = sourceGrid[data.targetClassId]?.[data.targetDay]?.[data.targetPeriod];
          const offerCell = sourceGrid[data.offerClassId]?.[data.offerDay]?.[data.offerPeriod];

          if (targetCell && offerCell) {
            const nextGrid: TimetableGrid = {
              ...sourceGrid,
              [data.targetClassId]: {
                ...sourceGrid[data.targetClassId],
                [data.targetDay]: {
                  ...sourceGrid[data.targetClassId][data.targetDay],
                  [data.targetPeriod]: {
                    ...offerCell,
                    classId: data.targetClassId,
                    isManual: false
                  }
                }
              }
            };
            nextGrid[data.offerClassId] = {
              ...nextGrid[data.offerClassId],
              [data.offerDay]: {
                ...nextGrid[data.offerClassId][data.offerDay],
                [data.offerPeriod]: {
                  ...targetCell,
                  classId: data.offerClassId,
                  isManual: false
                }
              }
            };

            storage.publishTimetable(nextGrid, 'Swap Approval System', undefined, true)
              .then(() => {
                const newHistory: HistoryEntry = {
                  id: crypto.randomUUID(),
                  timestamp: Date.now(),
                  action: 'Swap Approved',
                  user: 'System',
                  snapshot: nextGrid
                };
                storage.addHistory(newHistory);
              })
              .catch((err: any) => {
                const latestReqs = storage.getRequests();
                const rIdx = latestReqs.findIndex(r => r.id === req.id);
                if (rIdx !== -1) {
                  latestReqs[rIdx] = previousRequest;
                  memSet(KEYS.REQUESTS, JSON.stringify(latestReqs));
                  cloud.pushItem(KEYS.REQUESTS, req.id, previousRequest);
                }
                const errMsg = err?.message || 'Failed to publish swap to server.';
                if (onAsyncError) onAsyncError(errMsg);
                cloud.notify(true);
              });
          }
        }
      }

      const readableType =
        req.type === 'AUTOMATED_SWAP' || req.type === 'SWAP'
          ? 'Period Swap'
          : req.type === 'OFF_DAY'
            ? 'Off-Day'
            : String(req.type || 'Schedule').replace(/_/g, ' ');
      const readableStatus = req.status === 'APPROVED' ? 'Approved' : req.status === 'REJECTED' ? 'Rejected' : req.status;

      storage.addNotification({
        recipientId: req.teacherId,
        title: `${readableType} Request ${readableStatus}`,
        message: `Your ${readableType.toLowerCase()} request has been ${readableStatus.toLowerCase()} by Administration.`,
        details: `Status: ${readableStatus}. ${req.status === 'APPROVED' ? 'Approved changes have been applied to your timetable.' : 'Please contact Administration if you have questions.'}`,
        type: req.status === 'APPROVED' ? 'SUCCESS' : 'ALERT',
        category: 'REQUEST'
      });
      return { applied: true };
    }
    return { applied: false, error: 'Request not found.' };
  },

  // --- ROOMS ---
  getRooms: (): Room[] => {
    const sig = getKeySig(KEYS.ROOMS);
    const cached = parsedCache.get(KEYS.ROOMS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const data = memGet(KEYS.ROOMS);
    let rooms = safeParseArray<Room>(data, []);
    if (rooms.length === 0) {
      rooms = [
        { id: 'rm1', name: 'Science Laboratory 1', capacity: 35, type: 'LAB', description: 'Physics & Chemistry lab with experiment benches' },
        { id: 'rm2', name: 'Computer Science Lab', capacity: 30, type: 'LAB', description: '30 Workstations with ICT facilities' },
        { id: 'rm3', name: 'Main Assembly Hall', capacity: 300, type: 'HALL', description: 'Multipurpose hall for exams & events' },
        { id: 'rm4', name: 'Sports Field', capacity: 200, type: 'FIELD', description: 'Outdoor track and football pitch' },
        { id: 'rm5', name: 'SS3 Science Block', capacity: 40, type: 'CLASSROOM', description: 'Senior Secondary classroom' }
      ];
      memSet(KEYS.ROOMS, JSON.stringify(rooms));
    }
    parsedCache.set(KEYS.ROOMS, { sig: getKeySig(KEYS.ROOMS), value: rooms });
    return [...rooms];
  },
  saveRoom: (room: Room) => {
    const rooms = storage.getRooms();
    const idx = rooms.findIndex(r => r.id === room.id);
    if (idx >= 0) rooms[idx] = room;
    else rooms.push(room);
    memSet(KEYS.ROOMS, JSON.stringify(rooms));
    cloud.pushItem(KEYS.ROOMS, room.id, room);
  },
  deleteRoom: (id: string) => {
    const rooms = storage.getRooms();
    const updated = rooms.filter(r => r.id !== id);
    memSet(KEYS.ROOMS, JSON.stringify(updated));
    cloud.deleteItem(KEYS.ROOMS, id);
  },

  // --- EXAM SESSIONS ---
  getExamSessions: (): ExamSession[] => {
    const sig = getKeySig(KEYS.EXAMS);
    const cached = parsedCache.get(KEYS.EXAMS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<ExamSession>(memGet(KEYS.EXAMS), []);
    parsedCache.set(KEYS.EXAMS, { sig, value: result });
    return [...result];
  },
  saveExamSession: (exam: ExamSession) => {
    const exams = storage.getExamSessions();
    const idx = exams.findIndex(e => e.id === exam.id);
    if (idx >= 0) exams[idx] = exam;
    else exams.push(exam);
    const bounded = enforceListRetentionAndBudget(KEYS.EXAMS, exams);
    memSet(KEYS.EXAMS, JSON.stringify(bounded));
    cloud.pushItem(KEYS.EXAMS, exam.id, exam);
  },
  deleteExamSession: (id: string) => {
    const exams = storage.getExamSessions();
    const updated = exams.filter(e => e.id !== id);
    memSet(KEYS.EXAMS, JSON.stringify(updated));
    cloud.deleteItem(KEYS.EXAMS, id);
  },

  // --- JAMB TIMETABLE MANAGEMENT (Additive Layer) ---
  getJambConfig: (): JambConfig => {
    const sig = getKeySig(KEYS.JAMB_CONFIG);
    const cached = parsedCache.get(KEYS.JAMB_CONFIG);
    if (cached && cached.sig === sig) {
      return { ...cached.value, days: [...cached.value.days], periods: [...cached.value.periods] };
    }
    const raw = memGet(KEYS.JAMB_CONFIG);
    let parsed: JambConfig = { ...DEFAULT_JAMB_CONFIG, days: [], periods: [] };
    if (raw) {
      try {
        parsed = normalizeJambConfig(JSON.parse(raw));
      } catch {}
    }
    parsedCache.set(KEYS.JAMB_CONFIG, { sig, value: parsed });
    return { ...parsed, days: [...parsed.days], periods: [...parsed.periods] };
  },
  saveJambConfig: async (config: JambConfig) => {
    const normalized = normalizeJambConfig({ ...config, updatedAt: Date.now() });
    memSet(KEYS.JAMB_CONFIG, JSON.stringify(normalized));
    await cloud.pushObject(KEYS.JAMB_CONFIG, normalized);
  },
  getJambSubjects: (): JambSubject[] => {
    const sig = getKeySig(KEYS.JAMB_SUBJECTS);
    const cached = parsedCache.get(KEYS.JAMB_SUBJECTS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<any>(memGet(KEYS.JAMB_SUBJECTS), [])
      .map(s => normalizeJambSubject(s))
      .filter((s): s is JambSubject => Boolean(s));
    parsedCache.set(KEYS.JAMB_SUBJECTS, { sig, value: result });
    return [...result];
  },
  saveJambSubject: async (subject: JambSubject) => {
    const normalized = normalizeJambSubject({ ...subject, updatedAt: Date.now() });
    if (!normalized) return;
    const list = storage.getJambSubjects();
    const idx = list.findIndex(s => s.id === normalized.id);
    if (idx >= 0) list[idx] = normalized;
    else list.push(normalized);
    memSet(KEYS.JAMB_SUBJECTS, JSON.stringify(list));
    await cloud.pushItem(KEYS.JAMB_SUBJECTS, normalized.id, normalized);
  },
  deleteJambSubject: async (id: string, cascadeAssignments: boolean = false) => {
    const prevSubjects = storage.getJambSubjects();
    const prevAssignments = storage.getJambAssignments();
    const updatedSubjects = prevSubjects.filter(s => s.id !== id);
    const removedIds = cascadeAssignments
      ? prevAssignments.filter(a => a.jambSubjectId === id).map(a => a.id)
      : [];
    const remainingAssignments = cascadeAssignments
      ? prevAssignments.filter(a => a.jambSubjectId !== id)
      : prevAssignments;

    // Optimistic local update
    memSet(KEYS.JAMB_SUBJECTS, JSON.stringify(updatedSubjects));
    if (cascadeAssignments && removedIds.length > 0) {
      memSet(KEYS.JAMB_ASSIGNMENTS, JSON.stringify(remainingAssignments));
    }

    const beforeTs = Date.now();
    if (removedIds.length > 0) {
      const updates: Record<string, any> = {
        [`${KEYS.JAMB_SUBJECTS}.${id}`]: null,
      };
      for (const aid of removedIds) {
        updates[`${KEYS.JAMB_ASSIGNMENTS}.${aid}`] = null;
      }
      await cloud.pushUpdates(updates);
      const latestErr = cloud.getRecentErrors()[0];
      if (latestErr && latestErr.timestamp >= beforeTs && latestErr.operation === 'pushUpdates') {
        await cloud.fetchLatestFromApi(true);
        throw new Error('Server could not delete this JAMB subject. Please try again.');
      }
    } else {
      await cloud.deleteItem(KEYS.JAMB_SUBJECTS, id);
      const latestErr = cloud.getRecentErrors()[0];
      if (latestErr && latestErr.timestamp >= beforeTs && latestErr.operation === `deleteItem(${KEYS.JAMB_SUBJECTS}, ${id})`) {
        await cloud.fetchLatestFromApi(true);
        throw new Error('Server could not delete this JAMB subject. Please try again.');
      }
    }
  },
  getJambAssignments: (): JambAssignment[] => {
    const sig = getKeySig(KEYS.JAMB_ASSIGNMENTS);
    const cached = parsedCache.get(KEYS.JAMB_ASSIGNMENTS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<any>(memGet(KEYS.JAMB_ASSIGNMENTS), [])
      .map(a => normalizeJambAssignment(a))
      .filter((a): a is JambAssignment => Boolean(a));
    parsedCache.set(KEYS.JAMB_ASSIGNMENTS, { sig, value: result });
    return [...result];
  },
  saveJambAssignment: async (assignment: JambAssignment) => {
    const normalized = normalizeJambAssignment({ ...assignment, updatedAt: Date.now() });
    if (!normalized) return;
    const list = storage.getJambAssignments();
    const idx = list.findIndex(a => a.id === normalized.id);
    if (idx >= 0) list[idx] = normalized;
    else list.push(normalized);
    memSet(KEYS.JAMB_ASSIGNMENTS, JSON.stringify(list));
    await cloud.pushItem(KEYS.JAMB_ASSIGNMENTS, normalized.id, normalized);
  },
  deleteJambAssignment: async (id: string) => {
    const beforeTs = Date.now();
    const updated = storage.getJambAssignments().filter(a => a.id !== id);
    memSet(KEYS.JAMB_ASSIGNMENTS, JSON.stringify(updated));
    await cloud.deleteItem(KEYS.JAMB_ASSIGNMENTS, id);
    const latestErr = cloud.getRecentErrors()[0];
    if (latestErr && latestErr.timestamp >= beforeTs && latestErr.operation === `deleteItem(${KEYS.JAMB_ASSIGNMENTS}, ${id})`) {
      await cloud.fetchLatestFromApi(true);
      throw new Error('Server could not delete this JAMB lesson. Please try again.');
    }
  },
  cleanupOrphanedTeachers: async (): Promise<{
    success: boolean;
    removedCount: number;
    removedFromTimetable: number;
    removedFromDraft: number;
    removedFromJambSubjects: number;
    removedFromJambAssignments: number;
    removedTeacherIds: string[];
  }> => {
    const token = memGet(KEYS.AUTH_TOKEN);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const res = await fetch('/api/jamb/cleanup-orphaned-teachers', {
      method: 'POST',
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.success) {
      throw new Error(data?.error || 'Could not remove missing teacher references.');
    }
    await cloud.fetchLatestFromApi(true);
    cloud.notify();
    const removedCount =
      Number(data.removedFromTimetable || 0) +
      Number(data.removedFromDraft || 0) +
      Number(data.removedFromJambSubjects || 0) +
      Number(data.removedFromJambAssignments || 0);
    return {
      success: true,
      removedCount,
      removedFromTimetable: Number(data.removedFromTimetable || 0),
      removedFromDraft: Number(data.removedFromDraft || 0),
      removedFromJambSubjects: Number(data.removedFromJambSubjects || 0),
      removedFromJambAssignments: Number(data.removedFromJambAssignments || 0),
      removedTeacherIds: Array.isArray(data.removedTeacherIds) ? data.removedTeacherIds : [],
    };
  },

  // --- EMAIL DISPATCH ---
  sendEmailNotification: async (
    recipientEmail: string,
    title: string,
    message: string,
    options?: { details?: string; category?: string; recipientName?: string }
  ) => {
    try {
      const token = memGet(KEYS.AUTH_TOKEN);
      await fetch('/api/notifications/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          recipientEmail,
          title,
          message,
          details: options?.details || '',
          category: options?.category || 'ACADEMIC NOTICE',
          recipientName: options?.recipientName || ''
        })
      });
    } catch (e) {
      console.warn('[Mailer] Could not send email notification:', e);
    }
  },

  // --- NOTIFICATIONS ---
  getNotifications: (recipientId: string): AppNotification[] => {
    const sig = getKeySig(KEYS.NOTIFICATIONS);
    const cached = parsedCache.get(KEYS.NOTIFICATIONS);
    let sortedAll: AppNotification[];
    if (cached && cached.sig === sig) {
      sortedAll = cached.value;
    } else {
      sortedAll = safeParseArray<AppNotification>(memGet(KEYS.NOTIFICATIONS), [])
        .filter(n => !!n)
        .sort((a, b) => b.timestamp - a.timestamp);
      parsedCache.set(KEYS.NOTIFICATIONS, { sig, value: sortedAll });
    }
    return sortedAll.filter(n => n.recipientId === recipientId || n.recipientId === 'ALL');
  },
  addNotification: (note: Omit<AppNotification, 'id' | 'timestamp' | 'isRead'>) => {
    const data = memGet(KEYS.NOTIFICATIONS);
    const all: AppNotification[] = safeParseArray<AppNotification>(data, []);

    const newNote: AppNotification = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      isRead: false,
      ...note
    };

    const bounded = enforceListRetentionAndBudget(KEYS.NOTIFICATIONS, [newNote, ...all]);
    memSet(KEYS.NOTIFICATIONS, JSON.stringify(bounded));
    cloud.pushItem(KEYS.NOTIFICATIONS, newNote.id, newNote);

    const shouldEmail =
      note.category === 'REQUEST' ||
      note.category === 'TIMETABLE' ||
      note.category === 'SYSTEM' ||
      note.type === 'ALERT' ||
      note.type === 'SUCCESS';
    if (shouldEmail && note.recipientId && note.recipientId !== 'ALL') {
      const teachers = storage.getTeachers();
      const teacher = teachers.find(t => t.id === note.recipientId);
      if (teacher && teacher.contactEmail && teacher.preferences?.emailNotifications !== false) {
        storage.sendEmailNotification(teacher.contactEmail, note.title, note.message, {
          details: note.details,
          category: note.type === 'ALERT' ? 'ALERT' : note.category,
          recipientName: teacher.name
        });
      }
    }
  },
  markRead: (id: string) => {
    const data = memGet(KEYS.NOTIFICATIONS);
    const all: AppNotification[] = safeParseArray<AppNotification>(data, []);
    const idx = all.findIndex(n => n.id === id);
    if (idx !== -1) {
      all[idx] = { ...all[idx], isRead: true };
      memSet(KEYS.NOTIFICATIONS, JSON.stringify(all));
      cloud.pushItem(KEYS.NOTIFICATIONS, id, all[idx]);
    }
  },
  markAllRead: (recipientId: string) => {
    const data = memGet(KEYS.NOTIFICATIONS);
    let all: AppNotification[] = safeParseArray<AppNotification>(data, []);
    const updates: Record<string, any> = {};
    all = all.map(n => {
      if ((n.recipientId === recipientId || n.recipientId === 'ALL') && !n.isRead) {
        const updated = { ...n, isRead: true };
        updates[`${KEYS.NOTIFICATIONS}.${n.id}`] = updated;
        return updated;
      }
      return n;
    });
    memSet(KEYS.NOTIFICATIONS, JSON.stringify(all));
    cloud.pushUpdates(updates);
  },
  deleteNotification: (id: string) => {
    const data = memGet(KEYS.NOTIFICATIONS);
    if (data) {
      const all: AppNotification[] = safeParseArray<AppNotification>(data, []);
      const updated = all.filter(n => n.id !== id);
      memSet(KEYS.NOTIFICATIONS, JSON.stringify(updated));
      cloud.deleteItem(KEYS.NOTIFICATIONS, id);
    }
  },
  clearNotifications: (recipientId: string) => {
    const data = memGet(KEYS.NOTIFICATIONS);
    let all: AppNotification[] = safeParseArray<AppNotification>(data, []);
    const remaining = all.filter(n => n.recipientId !== recipientId);
    memSet(KEYS.NOTIFICATIONS, JSON.stringify(remaining));
    cloud.pushObject(KEYS.NOTIFICATIONS, remaining);
  },

  // --- CHAT ---
  getChatMessages: (): ChatMessage[] => {
    const sig = getKeySig(KEYS.CHAT);
    const cached = parsedCache.get(KEYS.CHAT);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<ChatMessage>(memGet(KEYS.CHAT), []);
    parsedCache.set(KEYS.CHAT, { sig, value: result });
    return [...result];
  },
  addChatMessage: (msg: ChatMessage) => {
    const msgs = enforceListRetentionAndBudget(KEYS.CHAT, [...storage.getChatMessages(), msg]);
    memSet(KEYS.CHAT, JSON.stringify(msgs));
    cloud.pushItem(KEYS.CHAT, msg.id, msg);

    if (msg.isFlagged) {
      storage.addNotification({
        recipientId: 'ADMIN',
        title: 'Content Moderation Alert',
        message: `Flagged message from ${msg.senderName}`,
        details: `Content: "${msg.content}"\nSent at: ${new Date(msg.timestamp).toLocaleString()}`,
        type: 'ALERT',
        category: 'CHAT'
      });
    }
  },
  flagMessage: (id: string, reason: string) => {
    const msgs = storage.getChatMessages();
    const idx = msgs.findIndex(m => m.id === id);
    if (idx !== -1) {
      msgs[idx] = { ...msgs[idx], isFlagged: true, handled: false };
      memSet(KEYS.CHAT, JSON.stringify(msgs));
      cloud.pushItem(KEYS.CHAT, id, msgs[idx]);

      storage.addNotification({
        recipientId: 'ADMIN',
        title: 'Message Flagged',
        message: `Inappropriate content detected from ${msgs[idx].senderName}`,
        details: `Reason: ${reason}\nContent: "${msgs[idx].content}"`,
        type: 'ALERT',
        category: 'CHAT'
      });
    }
  },
  resolveFlaggedMessage: (id: string) => {
    const msgs = storage.getChatMessages();
    const idx = msgs.findIndex(m => m.id === id);
    if (idx !== -1) {
      msgs[idx] = { ...msgs[idx], handled: true };
      memSet(KEYS.CHAT, JSON.stringify(msgs));
      cloud.pushItem(KEYS.CHAT, id, msgs[idx]);
    }
  },

  // --- THEME & SETTINGS ---
  getTheme: (): string => {
    const data = memGet(KEYS.THEME);
    try { return data ? JSON.parse(data) : 'DEFAULT'; } catch { return data || 'DEFAULT'; }
  },
  setTheme: (theme: string) => {
    memSet(KEYS.THEME, JSON.stringify(theme));
    cloud.pushObject(KEYS.THEME, theme);
  },
  getSettings: (): AppSettings => {
    const sig = getKeySig(KEYS.SETTINGS);
    const cached = parsedCache.get(KEYS.SETTINGS);
    if (cached && cached.sig === sig) {
      return { ...cached.value };
    }

    const data = memGet(KEYS.SETTINGS);
    const defaults: AppSettings = {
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
    let result = defaults;
    if (data) {
      try {
        const parsed = JSON.parse(data);
        const safeNum = (val: any, fallback: number, min: number, max: number) => {
          const n = Number(val);
          return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : fallback;
        };
        const validTime = typeof parsed.schoolStartTime === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(parsed.schoolStartTime)
          ? parsed.schoolStartTime
          : defaults.schoolStartTime;
        const validTerm = parsed.currentTerm === '1st Term' || parsed.currentTerm === '2nd Term' || parsed.currentTerm === '3rd Term'
          ? parsed.currentTerm
          : defaults.currentTerm;
        const validDist = parsed.defaultDistributionMode === 'EVEN_RANDOM' || parsed.defaultDistributionMode === 'CORE_MORNING'
          ? parsed.defaultDistributionMode
          : defaults.defaultDistributionMode;
        const validGoal = parsed.defaultOptimizationGoal === 'BALANCED' || parsed.defaultOptimizationGoal === 'TEACHER_FRIENDLY' || parsed.defaultOptimizationGoal === 'STUDENT_FRIENDLY'
          ? parsed.defaultOptimizationGoal
          : defaults.defaultOptimizationGoal;

        result = {
          schoolName: typeof parsed.schoolName === 'string' && parsed.schoolName.trim() ? parsed.schoolName : defaults.schoolName,
          currentSession: typeof parsed.currentSession === 'string' && parsed.currentSession.trim() ? parsed.currentSession : defaults.currentSession,
          currentTerm: validTerm,
          term: parsed.term,
          schoolStartTime: validTime,
          periodDuration: safeNum(parsed.periodDuration, defaults.periodDuration, 20, 90),
          breakDurationShort: safeNum(parsed.breakDurationShort, defaults.breakDurationShort, 5, 45),
          breakDurationLong: safeNum(parsed.breakDurationLong, defaults.breakDurationLong, 10, 90),
          maxConsecutiveTeacherPeriods: safeNum(parsed.maxConsecutiveTeacherPeriods, defaults.maxConsecutiveTeacherPeriods, 2, 6),
          maxWeeklyPeriodsPerTeacher: safeNum(parsed.maxWeeklyPeriodsPerTeacher, defaults.maxWeeklyPeriodsPerTeacher, 10, 38),
          defaultDistributionMode: validDist,
          defaultOptimizationGoal: validGoal,
          respectTeacherPreferences: typeof parsed.respectTeacherPreferences === 'boolean' ? parsed.respectTeacherPreferences : defaults.respectTeacherPreferences,
          fridayRelaxation: typeof parsed.fridayRelaxation === 'boolean' ? parsed.fridayRelaxation : defaults.fridayRelaxation,
        };
      } catch {}
    }
    parsedCache.set(KEYS.SETTINGS, { sig, value: result });
    return { ...result };
  },
  saveSettings: (settings: AppSettings) => {
    memSet(KEYS.SETTINGS, JSON.stringify(settings));
    cloud.pushObject(KEYS.SETTINGS, settings);
  },

  // --- TEACHER ABSENCES ---
  getAbsences: (): TeacherAbsence[] => {
    const sig = getKeySig(KEYS.ABSENCES);
    const cached = parsedCache.get(KEYS.ABSENCES);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<TeacherAbsence>(memGet(KEYS.ABSENCES), []);
    parsedCache.set(KEYS.ABSENCES, { sig, value: result });
    return [...result];
  },
  saveAbsence: (absence: TeacherAbsence) => {
    const list = storage.getAbsences();
    const idx = list.findIndex(a => a.id === absence.id);
    if (idx >= 0) list[idx] = absence;
    else list.unshift(absence);
    const bounded = enforceListRetentionAndBudget(KEYS.ABSENCES, list);
    memSet(KEYS.ABSENCES, JSON.stringify(bounded));
    cloud.pushItem(KEYS.ABSENCES, absence.id, absence);
  },
  deleteAbsence: (id: string) => {
    const list = storage.getAbsences();
    const updated = list.filter(a => a.id !== id);
    memSet(KEYS.ABSENCES, JSON.stringify(updated));
    cloud.deleteItem(KEYS.ABSENCES, id);
  },

  // --- AUDIT LOGS ---
  getAuditLogs: (): AuditLogEntry[] => {
    const sig = getKeySig(KEYS.AUDIT_LOGS);
    const cached = parsedCache.get(KEYS.AUDIT_LOGS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }
    const result = safeParseArray<AuditLogEntry>(memGet(KEYS.AUDIT_LOGS), []);
    parsedCache.set(KEYS.AUDIT_LOGS, { sig, value: result });
    return [...result];
  },
  addAuditLog: (entry: Omit<AuditLogEntry, 'id' | 'timestamp'>) => {
    const logs = storage.getAuditLogs();
    const newLog: AuditLogEntry = {
      ...entry,
      id: 'audit_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
      timestamp: Date.now()
    };
    const bounded = enforceListRetentionAndBudget(KEYS.AUDIT_LOGS, [newLog, ...logs]);
    memSet(KEYS.AUDIT_LOGS, JSON.stringify(bounded));
    cloud.pushItem(KEYS.AUDIT_LOGS, newLog.id, newLog);
  },

  // --- SCHOOLS & MULTI-SCHOOL PORTAL ---
  getSchools: (): School[] => {
    const sig = getKeySig(KEYS.SCHOOLS);
    const cached = parsedCache.get(KEYS.SCHOOLS);
    if (cached && cached.sig === sig) {
      return [...cached.value];
    }

    const data = memGet(KEYS.SCHOOLS);
    let schools = safeParseArray<School>(data, []);
    const origLen = schools.length;
    schools = schools.filter(s => s && (s.id === 'ota_total_academy' || (typeof s.id === 'string' && s.id.startsWith('sch_'))));
    let dirty = schools.length !== origLen;

    if (!schools || schools.length === 0) {
      schools = [DEFAULT_SCHOOLS[0]];
      dirty = true;
    } else {
      const hasOta = schools.some(s => s.id === 'ota_total_academy');
      if (!hasOta) {
        schools.unshift(DEFAULT_SCHOOLS[0]);
        dirty = true;
      }
    }
    if (dirty) {
      memSet(KEYS.SCHOOLS, JSON.stringify(schools));
    }
    parsedCache.set(KEYS.SCHOOLS, { sig: getKeySig(KEYS.SCHOOLS), value: schools });
    return [...schools];
  },

  saveSchool: (school: School) => {
    const schools = storage.getSchools();
    const idx = schools.findIndex(s => s.id === school.id);
    if (idx >= 0) schools[idx] = school;
    else schools.push(school);
    memSet(KEYS.SCHOOLS, JSON.stringify(schools));
    if (school.id !== 'ota_total_academy') {
      cloud.pushItem(KEYS.SCHOOLS, school.id, school);
    }
    cloud.notify();
  },

  registerSchoolSecurely: async (payload: {
    name: string;
    code: string;
    motto?: string;
    address?: string;
    themeColor?: string;
    adminEmail?: string;
    adminPhone?: string;
    accreditationNumber?: string;
    adminPasskey?: string;
    adminUsername?: string;
    adminPassword?: string;
  }): Promise<{ success: boolean; school?: School; error?: string }> => {
    try {
      const token = memGet(KEYS.AUTH_TOKEN);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch('/api/schools', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success || !data?.school) {
        return {
          success: false,
          error: data?.error || `Failed to register school (status ${res.status}).`
        };
      }

      const newSchool: School = data.school;
      const schools = storage.getSchools();
      const idx = schools.findIndex(s => s.id === newSchool.id);
      if (idx >= 0) schools[idx] = newSchool;
      else schools.push(newSchool);
      memSet(KEYS.SCHOOLS, JSON.stringify(schools));

      cloud.fetchLatestFromApi(true).catch(() => {});
      cloud.notify();
      return { success: true, school: newSchool };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unable to reach registration server.' };
    }
  },

  deleteSchoolSecurely: async (schoolId: string, adminPasskey?: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const token = memGet(KEYS.AUTH_TOKEN);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch(`/api/schools/${schoolId}`, {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ adminPasskey })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { success: false, error: data?.error || 'Authorization rejected.' };
      }

      const schools = storage.getSchools().filter(s => s.id !== schoolId);
      memSet(KEYS.SCHOOLS, JSON.stringify(schools));
      cloud.deleteItem(KEYS.SCHOOLS, schoolId);

      cloud.notify();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Error deleting school' };
    }
  },

  getCurrentSchool: (): School => {
    const sig = `${getKeySig(KEYS.CURRENT_SCHOOL)}:${getKeySig(KEYS.SCHOOLS)}`;
    const cached = parsedCache.get(KEYS.CURRENT_SCHOOL);
    if (cached && cached.sig === sig) {
      return cached.value;
    }

    const currentStr = memGet(KEYS.CURRENT_SCHOOL);
    let result: School | null = null;
    if (currentStr) {
      try {
        const parsed = JSON.parse(currentStr);
        if (parsed && parsed.name) result = parsed;
      } catch {}
    }
    if (!result) {
      const schools = storage.getSchools();
      result = schools.find(s => s && s.id === 'ota_total_academy') || schools[0] || DEFAULT_SCHOOLS[0];
    }
    parsedCache.set(KEYS.CURRENT_SCHOOL, { sig, value: result });
    return result;
  },

  setCurrentSchool: (school: School | null) => {
    const prev = memGet(KEYS.CURRENT_SCHOOL);
    if (school) {
      const next = JSON.stringify(school);
      if (prev === next) return;
      memSet(KEYS.CURRENT_SCHOOL, next);
    } else {
      if (prev === null) return;
      memRemove(KEYS.CURRENT_SCHOOL);
    }
    cloud.notify(false);
  },

  // --- TEACHER APPROVALS & ANTI-IMPOSTER GATE ---
  getPendingTeachers: (schoolId?: string): Teacher[] => {
    const teachers = storage.getTeachers();
    return teachers.filter(t => {
      const isPending = t.isApproved === false || t.approvalStatus === 'PENDING';
      if (!isPending) return false;
      if (schoolId) return t.schoolId === schoolId;
      return true;
    });
  },

  approveTeacher: (teacherId: string, adminName: string = 'Administrator') => {
    const teachers = storage.getTeachers();
    const idx = teachers.findIndex(t => t.id === teacherId);
    if (idx !== -1) {
      teachers[idx] = {
        ...teachers[idx],
        isApproved: true,
        approvalStatus: 'APPROVED',
        rejectionReason: undefined
      };
      memSet(KEYS.TEACHERS, JSON.stringify(teachers));
      cloud.pushItem(KEYS.TEACHERS, teacherId, teachers[idx]);

      storage.addNotification({
        recipientId: teacherId,
        title: 'Faculty Verification Approved ✅',
        message: `Welcome to the faculty! Your identity has been verified by ${adminName}. You now have full access to your school timetable and dashboard.`,
        details: 'All security checks passed. Anti-imposter verification complete.',
        type: 'SUCCESS',
        category: 'SYSTEM'
      });

      storage.addAuditLog({
        actorName: adminName,
        actorRole: 'ADMIN',
        action: 'TEACHER_VERIFIED',
        details: `Approved genuine faculty account for ${teachers[idx].name} (@${teachers[idx].username}). Imposter check passed.`
      });

      cloud.notify();
    }
  },

  rejectTeacher: (teacherId: string, reason: string = 'Unverified identity / Imposter suspected', adminName: string = 'Administrator', deleteAccount: boolean = false) => {
    const teachers = storage.getTeachers();
    const teacher = teachers.find(t => t.id === teacherId);
    if (!teacher) return;

    if (deleteAccount) {
      storage.deleteTeacher(teacherId);
    } else {
      const idx = teachers.findIndex(t => t.id === teacherId);
      if (idx !== -1) {
        teachers[idx] = {
          ...teachers[idx],
          isApproved: false,
          approvalStatus: 'REJECTED',
          rejectionReason: reason
        };
        memSet(KEYS.TEACHERS, JSON.stringify(teachers));
        cloud.pushItem(KEYS.TEACHERS, teacherId, teachers[idx]);
      }
    }

    storage.addAuditLog({
      actorName: adminName,
      actorRole: 'ADMIN',
      action: 'TEACHER_REJECTED',
      details: `Flagged and denied unverified account ${teacher.name} (@${teacher.username}). Reason: ${reason}`
    });

    cloud.notify();
  },

  resetSystem: async (devToken?: string) => {
    const keepKeys = new Set([KEYS.AUTH_TOKEN, KEYS.ADMIN_SESSION, KEYS.TEACHER_SESSION]);
    for (const k of Object.values(KEYS)) {
      if (!keepKeys.has(k)) {
        memRemove(k);
      }
    }

    try {
      const token = devToken || storage.getAuthToken();
      await fetch('/api/sync/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({})
      });
    } catch {}

    try {
      await cloud.resetServer();
    } catch {}

    await cloud.fetchLatestFromApi(true);
    cloud.notify();
  },

  cloudSync: cloud,
  getRecentErrors: () => cloud.getRecentErrors(),
  fetchLatestFromApi: (forceFull?: boolean) => cloud.fetchLatestFromApi(forceFull),

  fetchMyCalendarLink: async (): Promise<{ calendarPath: string; token?: string }> => {
    const headers: Record<string, string> = {};
    const token = memGet(KEYS.AUTH_TOKEN);
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/calendar/my-link', { headers });
    if (!res.ok) throw new Error('Unable to load personal calendar feed URL');
    return res.json();
  },

  // --- VERSIONING, WHAT'S NEW & SYSTEM HEALTH (Zero local storage; server-authoritative) ---
  fetchReleaseHistory: async () => {
    const headers: Record<string, string> = {};
    const token = memGet(KEYS.AUTH_TOKEN);
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/releases/history', { headers });
    if (!res.ok) throw new Error('Unable to load release history');
    return res.json();
  },
  fetchWhatsNew: async () => {
    const headers: Record<string, string> = {};
    const token = memGet(KEYS.AUTH_TOKEN);
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/releases/whats-new', { headers });
    if (!res.ok) throw new Error('Unable to load release announcements');
    return res.json();
  },
  acknowledgeRelease: async (releaseId: string, action: 'DISMISSED' | 'EXPLORED' = 'DISMISSED') => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = memGet(KEYS.AUTH_TOKEN);
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/releases/acknowledge', {
      method: 'POST',
      headers,
      body: JSON.stringify({ releaseId, action })
    });
    if (!res.ok) throw new Error('Failed to acknowledge release');
    return res.json();
  },
  fetchAdminSystemHealth: async () => {
    const headers: Record<string, string> = {};
    const token = memGet(KEYS.AUTH_TOKEN);
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch('/api/system/health', { headers });
    if (!res.ok) throw new Error('Failed to inspect database health');
    return res.json();
  }
};
