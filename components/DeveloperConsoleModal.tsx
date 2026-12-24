import React, { useState, useEffect, useRef } from 'react';
import {
  Lock,
  Trash2,
  RefreshCw,
  Download,
  Upload,
  AlertTriangle,
  CheckCircle2,
  X,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Sparkles,
  Activity,
  ShieldAlert,
  BookOpen,
  Users,
  Database,
  Key,
  Copy,
  Check,
  Search,
  Radio,
  Mail,
  ShieldCheck,
  UserCheck,
  UserX,
  FileJson,
  Send,
  Clock,
  Plus,
  Save,
  HardDrive,
  Code2,
  FolderOpen,
  History,
  GitBranch,
  Layers,
  Shield,
} from 'lucide-react';
import { storage } from '../services/storage';
import { SyncDiagnostics } from './SyncDiagnostics';
import {
  BackupMetadata,
  IntegrityReport,
  MigrationHistoryEntry,
  RecoveryLogEntry,
  ReleaseChannel,
  ReleaseRecord,
  ReleaseStatus,
  SchemaState,
  Teacher,
} from '../types';
import {
  CURRENT_APP_VERSION,
  CURRENT_BUILD_NUMBER,
  CURRENT_MIGRATION_VERSION,
  CURRENT_SCHEMA_VERSION,
  CURRENT_VERSION_NAME,
  formatReleaseDate,
} from '../services/versioning';

interface DeveloperConsoleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSystemResetCompleted?: () => void;
}

interface TelemetryData {
  status: string;
  uptimeSeconds: number;
  storeVersion: number;
  classCount: number;
  teacherCount: number;
  pendingApprovals?: number;
  pendingVerifications?: number;
  subjectCount: number;
  timetableClasses: number;
  requestCount?: number;
  sseClients?: number;
  emailConfigured?: {
    resend: boolean;
    smtp: boolean;
  };
  projectId: string;
  databaseId: string;
}

interface PendingVerificationItem {
  email: string;
  name: string;
  username: string;
  code: string;
  expiresAt: number;
  createdAt: number;
}

interface IntegrityAuditResult {
  healthy: boolean;
  summary: {
    teachers: number;
    classes: number;
    orphanedSlots: number;
    teacherDoubleBookings: number;
    roomDoubleBookings: number;
    streamViolations: number;
    pendingApprovals: number;
  };
  issues: {
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    category: string;
    message: string;
  }[];
}

interface StoreKeyInfo {
  key: string;
  type: string;
  count: number;
  bytes: number;
  preview: string;
}

interface FirebaseExplorerDoc {
  collection: 'ota_app_store' | 'schools' | 'ota_sync_diagnostics';
  id: string;
  updatedAt: number | null;
  bytes: number;
  itemCount: number;
  data?: any;
}

const LARGE_DOC_BYTES_THRESHOLD = 184320; // 180 KB threshold to avoid <textarea> DOM freeze

type DevTab = 'FIREBASE' | 'ACTIONS' | 'RELEASES' | 'PRESERVATION' | 'FACULTY' | 'EMAIL' | 'DIAGNOSTICS' | 'TELEMETRY';

interface PreservationOverviewState {
  schemaState: SchemaState;
  migrationRegistry: Array<{
    migrationId: string;
    name: string;
    description: string;
    fromSchemaVersion: number;
    toSchemaVersion: number;
    reversible: boolean;
  }>;
  migrationHistory: MigrationHistoryEntry[];
  backups: BackupMetadata[];
  recoveryLogs: RecoveryLogEntry[];
  integrityReport: IntegrityReport;
  protectedCollections: string[];
}

export const DeveloperConsoleModal: React.FC<DeveloperConsoleModalProps> = ({
  isOpen,
  onClose,
  onSystemResetCompleted,
}) => {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [devToken, setDevToken] = useState('');
  const [devAdminUsername, setDevAdminUsername] = useState('proxonline26');
  const [devStatusLoaded, setDevStatusLoaded] = useState(false);
  const [devSetupRequired, setDevSetupRequired] = useState(false);
  const [setupUsername, setSetupUsername] = useState('proxonline26');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [schoolReadyClearTeachers, setSchoolReadyClearTeachers] = useState(false);
  const [activeTab, setActiveTab] = useState<DevTab>('ACTIONS');

  // Telemetry & Integrity
  const [telemetry, setTelemetry] = useState<TelemetryData | null>(null);
  const [integrityReport, setIntegrityReport] = useState<IntegrityAuditResult | null>(null);

  // Faculty & Verification Codes
  const [teachersList, setTeachersList] = useState<Teacher[]>([]);
  const [adminsList, setAdminsList] = useState<Array<{
    id: string;
    name: string;
    username: string;
    adminEmail?: string;
    contactEmail?: string;
    email?: string;
    tier?: string;
    recoveryCode?: string;
  }>>([]);
  const [pendingVerifications, setPendingVerifications] = useState<PendingVerificationItem[]>([]);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [facultyFilter, setFacultyFilter] = useState<'ALL' | 'PENDING' | 'APPROVED'>('ALL');
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);
  const [passwordEditTeacherId, setPasswordEditTeacherId] = useState<string | null>(null);
  const [newTeacherPassword, setNewTeacherPassword] = useState('');
  const [confirmDeleteTeacherId, setConfirmDeleteTeacherId] = useState<string | null>(null);

  // Email Diagnostic (populated from server configuration on developer login)
  const [developerEmail, setDeveloperEmail] = useState('');
  const [testEmailTarget, setTestEmailTarget] = useState('');
  const [emailDiagnosticResult, setEmailDiagnosticResult] = useState<{
    success: boolean;
    message: string;
  } | null>(null);

  // Store Key Inspector
  const [storeKeys, setStoreKeys] = useState<StoreKeyInfo[]>([]);
  const [selectedStoreKey, setSelectedStoreKey] = useState<string | null>(null);
  const [copiedStoreKey, setCopiedStoreKey] = useState<string | null>(null);

  // Safe App Cleanup (Timetable-Preserving)
  type CleanupCollectionKey =
    | 'ota_chat_messages'
    | 'ota_absences_v1'
    | 'ota_requests_v2'
    | 'ota_notifications_v2'
    | 'ota_audit_logs_v1';
  interface CleanupPreviewItem {
    id: string;
    title: string;
    subtitle: string;
    meta: string;
    timestamp: number;
  }
  const [cleanupCounts, setCleanupCounts] = useState({
    chat: 0,
    absences: 0,
    requests: 0,
    notifications: 0,
    auditLogs: 0,
    history: 0,
  });
  const [cleanupItems, setCleanupItems] = useState<Record<CleanupCollectionKey, CleanupPreviewItem[]>>({
    ota_chat_messages: [],
    ota_absences_v1: [],
    ota_requests_v2: [],
    ota_notifications_v2: [],
    ota_audit_logs_v1: [],
  });
  const [cleanupTab, setCleanupTab] = useState<CleanupCollectionKey>('ota_chat_messages');
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [confirmCleanupTarget, setConfirmCleanupTarget] = useState<string | null>(null);

  // Full Live Firebase Firestore Explorer & Editor
  const [firebaseDocs, setFirebaseDocs] = useState<FirebaseExplorerDoc[]>([]);
  const [firebaseCollectionStats, setFirebaseCollectionStats] = useState<Record<string, { count: number; totalBytes: number }>>({});
  const [firebaseMeta, setFirebaseMeta] = useState<{ projectId: string; databaseId: string } | null>(null);
  const [firebaseCollectionFilter, setFirebaseCollectionFilter] = useState<
    'ALL' | 'ota_app_store' | 'schools' | 'ota_sync_diagnostics'
  >('ALL');
  const [firebaseSearch, setFirebaseSearch] = useState('');
  const [selectedFirebaseDocKey, setSelectedFirebaseDocKey] = useState<string | null>(null);
  const [editorJson, setEditorJson] = useState('');
  const [editorJsonError, setEditorJsonError] = useState('');
  const [isNewDocMode, setIsNewDocMode] = useState(false);
  const [newDocCollection, setNewDocCollection] = useState<'ota_app_store' | 'schools' | 'ota_sync_diagnostics'>('ota_app_store');
  const [newDocId, setNewDocId] = useState('');
  const [confirmDeleteDocKey, setConfirmDeleteDocKey] = useState<string | null>(null);
  const [firebaseLoading, setFirebaseLoading] = useState(false);
  const [firebaseDocLoading, setFirebaseDocLoading] = useState(false);
  const [loadedDocData, setLoadedDocData] = useState<any>(undefined);
  const [largeDocExpanded, setLargeDocExpanded] = useState(false);
  const [copiedDocJson, setCopiedDocJson] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const firebaseDocCacheRef = useRef<Map<string, any>>(new Map());
  const docAbortRef = useRef<AbortController | null>(null);
  const jsonValidationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Release Lifecycle Management State
  const [releasesList, setReleasesList] = useState<ReleaseRecord[]>([]);
  const [releaseAckStats, setReleaseAckStats] = useState<Record<string, { total: number; dismissed: number; explored: number }>>({});
  const [releaseValidations, setReleaseValidations] = useState<Record<string, { ready: boolean; errors: string[]; warnings: string[] }>>({});
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releaseFormOpen, setReleaseFormOpen] = useState(false);
  const [confirmPublishReleaseId, setConfirmPublishReleaseId] = useState<string | null>(null);
  const [confirmRollbackReleaseId, setConfirmRollbackReleaseId] = useState<string | null>(null);
  const [rollbackBackupSelection, setRollbackBackupSelection] = useState('');
  const [releaseForm, setReleaseForm] = useState({
    id: '',
    version: '',
    versionName: '',
    buildNumber: String(CURRENT_BUILD_NUMBER + 1),
    channel: 'Stable' as ReleaseChannel,
    description: '',
    whyNecessary: '',
    whatChangedSummary: '',
    dataImpactNote: 'No existing data will be deleted or overwritten; verified pre-update backup runs automatically.',
    newFeaturesText: '',
    improvementsText: '',
    bugFixesText: '',
    securityUpdatesText: '',
    performanceText: '',
    knownIssuesText: '',
    targetSchemaVersion: String(CURRENT_SCHEMA_VERSION),
    targetMigrationVersion: String(CURRENT_MIGRATION_VERSION),
    userActionRequired: false,
    existingDataAffected: false,
  });

  // Preservation, Backups, Migrations & Integrity State
  const [preservationData, setPreservationData] = useState<PreservationOverviewState | null>(null);
  const [preservationLoading, setPreservationLoading] = useState(false);
  const [newBackupNote, setNewBackupNote] = useState('');
  const [confirmRestoreBackupId, setConfirmRestoreBackupId] = useState<string | null>(null);
  const [backupVerifyMap, setBackupVerifyMap] = useState<Record<string, { valid: boolean; errors: string[] }>>({});

  const devHeaders = (includeJson = true, override?: { token?: string }): Record<string, string> => {
    const token = override?.token ?? devToken;
    return {
      ...(includeJson ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  useEffect(() => {
    if (!isOpen) {
      docAbortRef.current?.abort();
      if (jsonValidationTimerRef.current) clearTimeout(jsonValidationTimerRef.current);
      firebaseDocCacheRef.current.clear();
      setPassword('');
      setDevToken('');
      setErrorMsg('');
      setSuccessMsg('');
      setConfirmWipe(false);
      setIsAuthenticated(false);
      setTelemetry(null);
      setIntegrityReport(null);
      setActiveTab('ACTIONS');
      setTeacherSearch('');
      setFacultyFilter('ALL');
      setCopiedCodeId(null);
      setPasswordEditTeacherId(null);
      setNewTeacherPassword('');
      setConfirmDeleteTeacherId(null);
      setEmailDiagnosticResult(null);
      setStoreKeys([]);
      setSelectedStoreKey(null);
      setFirebaseDocs([]);
      setFirebaseCollectionStats({});
      setFirebaseMeta(null);
      setFirebaseCollectionFilter('ALL');
      setFirebaseSearch('');
      setSelectedFirebaseDocKey(null);
      setEditorJson('');
      setEditorJsonError('');
      setLoadedDocData(undefined);
      setLargeDocExpanded(false);
      setFirebaseDocLoading(false);
      setIsNewDocMode(false);
      setNewDocId('');
      setConfirmDeleteDocKey(null);
      setReleasesList([]);
      setReleaseAckStats({});
      setReleaseValidations({});
      setReleaseFormOpen(false);
      setConfirmPublishReleaseId(null);
      setConfirmRollbackReleaseId(null);
      setPreservationData(null);
      setConfirmRestoreBackupId(null);
      setBackupVerifyMap({});
      setConfirmPassword('');
      setDevStatusLoaded(false);
    } else {
      setTeachersList(storage.getTeachers());
      fetch('/api/developer/status')
        .then(r => r.json())
        .then(data => {
          if (data?.success) {
            setDevSetupRequired(Boolean(data.setupRequired));
            if (typeof data.adminUsername === 'string' && data.adminUsername.trim()) {
              setDevAdminUsername(data.adminUsername.trim());
              setSetupUsername(data.adminUsername.trim());
            }
          }
        })
        .catch(() => {})
        .finally(() => setDevStatusLoaded(true));
    }
  }, [isOpen]);

  const showSuccess = (msg: string, duration = 4000) => {
    setErrorMsg('');
    setSuccessMsg(msg);
    if (duration > 0) {
      setTimeout(() => setSuccessMsg(''), duration);
    }
  };

  const loadTeachers = async (tokenOverride?: string) => {
    try {
      const res = await fetch('/api/developer/teachers', {
        headers: devHeaders(false, { token: tokenOverride }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.developerEmail === 'string' && data.developerEmail.includes('@')) {
          setDeveloperEmail(data.developerEmail);
          setTestEmailTarget(prev => prev || data.developerEmail);
        }
        if (Array.isArray(data.teachers)) setTeachersList(data.teachers);
        if (Array.isArray(data.admins)) setAdminsList(data.admins);
        if (Array.isArray(data.pendingVerifications)) setPendingVerifications(data.pendingVerifications);
        return;
      }
    } catch {}
    setTeachersList(storage.getTeachers());
  };

  const fetchTelemetry = async (tokenOverride?: string) => {
    try {
      const res = await fetch('/api/developer/telemetry', {
        headers: devHeaders(false, { token: tokenOverride }),
      });
      if (res.ok) {
        const data = await res.json();
        setTelemetry(data);
      }
    } catch {}
  };

  const loadStoreKeys = async () => {
    try {
      const res = await fetch('/api/developer/store-keys', {
        headers: devHeaders(false),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.keys)) {
          setStoreKeys(data.keys);
          if (!selectedStoreKey && data.keys.length > 0) {
            setSelectedStoreKey(data.keys[0].key);
          }
        }
      }
    } catch {}
  };

  const applyLoadedDocToEditor = (docData: any, bytes: number, forceExpand = false) => {
    setLoadedDocData(docData);
    setEditorJsonError('');
    if (!forceExpand && bytes > LARGE_DOC_BYTES_THRESHOLD) {
      setLargeDocExpanded(false);
      setEditorJson('');
    } else {
      setLargeDocExpanded(true);
      setEditorJson(JSON.stringify(docData ?? null, null, 2));
    }
  };

  const loadSingleFirebaseDoc = async (docItem: FirebaseExplorerDoc, forceRefresh = false) => {
    const key = `${docItem.collection}/${docItem.id}`;
    setSelectedFirebaseDocKey(key);
    setIsNewDocMode(false);
    setConfirmDeleteDocKey(null);
    setEditorJsonError('');

    if (!forceRefresh && firebaseDocCacheRef.current.has(key)) {
      const cached = firebaseDocCacheRef.current.get(key);
      applyLoadedDocToEditor(cached.data, cached.bytes ?? docItem.bytes);
      setFirebaseDocLoading(false);
      return;
    }

    docAbortRef.current?.abort();
    const controller = new AbortController();
    docAbortRef.current = controller;
    setFirebaseDocLoading(true);

    try {
      const url = `/api/developer/firebase/doc?collectionName=${encodeURIComponent(
        docItem.collection
      )}&docId=${encodeURIComponent(docItem.id)}`;
      const res = await fetch(url, { signal: controller.signal, headers: devHeaders(false) });
      const payload = await res.json();
      if (!res.ok || !payload.success) {
        throw new Error(payload.error || `Failed to load ${key}`);
      }
      const fetched = payload.document;
      firebaseDocCacheRef.current.set(key, { data: fetched.data, bytes: fetched.bytes });
      applyLoadedDocToEditor(fetched.data, fetched.bytes ?? docItem.bytes);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setErrorMsg(err?.message || `Failed to fetch document ${key}.`);
    } finally {
      if (docAbortRef.current === controller) {
        setFirebaseDocLoading(false);
      }
    }
  };

  const loadFirebaseExplorer = async (preserveSelectionKey?: string | null, forceRefresh = false) => {
    setFirebaseLoading(true);
    setErrorMsg('');
    if (forceRefresh) {
      firebaseDocCacheRef.current.clear();
    }
    try {
      const res = await fetch('/api/developer/firebase/explorer', {
        headers: devHeaders(false),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to read Cloud Firestore');
      }
      const docs: FirebaseExplorerDoc[] = Array.isArray(data.documents) ? data.documents : [];
      setFirebaseDocs(docs);
      setFirebaseCollectionStats(data.collectionStats || {});
      setFirebaseMeta({
        projectId: data.projectId || 'ota-smart-timetable',
        databaseId: data.databaseId || 'ai-studio-otasmarttimetabl-5b72f609-12f9-471e-8ea2-d4f3daede4d4',
      });

      const targetKey = preserveSelectionKey !== undefined ? preserveSelectionKey : selectedFirebaseDocKey;
      const matched = docs.find(d => `${d.collection}/${d.id}` === targetKey) || docs[0] || null;
      if (matched && !isNewDocMode) {
        await loadSingleFirebaseDoc(matched, forceRefresh);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load live Firebase documents.');
    } finally {
      setFirebaseLoading(false);
    }
  };

  const handleSelectFirebaseDoc = (docItem: FirebaseExplorerDoc) => {
    loadSingleFirebaseDoc(docItem, false);
  };

  const handleStartNewDoc = () => {
    docAbortRef.current?.abort();
    setFirebaseDocLoading(false);
    setIsNewDocMode(true);
    setConfirmDeleteDocKey(null);
    setSelectedFirebaseDocKey(null);
    setLoadedDocData(undefined);
    setLargeDocExpanded(true);
    const defaultCol = firebaseCollectionFilter === 'ALL' ? 'ota_app_store' : firebaseCollectionFilter;
    setNewDocCollection(defaultCol);
    setNewDocId('');
    const template =
      defaultCol === 'schools'
        ? { id: 'new_school_id', name: 'New School Name', code: 'NSN', motto: 'Academic Excellence' }
        : defaultCol === 'ota_sync_diagnostics'
          ? { deviceId: 'diag_device_1', timestamp: Date.now(), note: 'Diagnostic ping' }
          : { example: true, updatedBy: 'dev_console' };
    setEditorJson(JSON.stringify(template, null, 2));
    setEditorJsonError('');
  };

  const handleEditorJsonChange = (val: string) => {
    setEditorJson(val);
    if (jsonValidationTimerRef.current) clearTimeout(jsonValidationTimerRef.current);
    jsonValidationTimerRef.current = setTimeout(() => {
      try {
        JSON.parse(val);
        setEditorJsonError('');
      } catch (err: any) {
        setEditorJsonError(err?.message || 'Invalid JSON syntax');
      }
    }, 250);
  };

  const handleFormatEditorJson = () => {
    try {
      const parsed = JSON.parse(editorJson);
      setEditorJson(JSON.stringify(parsed, null, 2));
      setEditorJsonError('');
    } catch (err: any) {
      setEditorJsonError(err?.message || 'Cannot format invalid JSON');
    }
  };

  const handleSaveFirebaseDoc = async () => {
    let parsed: any;
    try {
      parsed = JSON.parse(editorJson);
      setEditorJsonError('');
    } catch (err: any) {
      setEditorJsonError(err?.message || 'Invalid JSON syntax');
      return;
    }

    let collectionName: 'ota_app_store' | 'schools' | 'ota_sync_diagnostics';
    let docId: string;

    if (isNewDocMode) {
      collectionName = newDocCollection;
      docId = newDocId.trim();
      if (!docId) {
        setErrorMsg('Please enter a valid Document ID.');
        return;
      }
    } else if (selectedFirebaseDocKey) {
      const slashIdx = selectedFirebaseDocKey.indexOf('/');
      collectionName = selectedFirebaseDocKey.slice(0, slashIdx) as any;
      docId = selectedFirebaseDocKey.slice(slashIdx + 1);
    } else {
      return;
    }

    setFirebaseLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/firebase/set-doc', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          collectionName,
          docId,
          data: parsed,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed writing document to Firebase');

      const savedKey = `${collectionName}/${docId}`;
      firebaseDocCacheRef.current.delete(savedKey);
      setIsNewDocMode(false);
      setSelectedFirebaseDocKey(savedKey);
      await loadFirebaseExplorer(savedKey, true);
      await storage.fetchLatestFromApi(true);
      await loadTeachers();
      await fetchTelemetry();
      showSuccess(data.message || `Saved ${savedKey} to Cloud Firestore.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save document to Firebase.');
    } finally {
      setFirebaseLoading(false);
    }
  };

  const handleDeleteFirebaseDoc = async (collectionName: string, docId: string) => {
    setFirebaseLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/firebase/delete-doc', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          collectionName,
          docId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed deleting Firestore document');

      firebaseDocCacheRef.current.delete(`${collectionName}/${docId}`);
      setConfirmDeleteDocKey(null);
      setSelectedFirebaseDocKey(null);
      setLoadedDocData(undefined);
      setEditorJson('');
      await loadFirebaseExplorer(null, false);
      await storage.fetchLatestFromApi(true);
      await loadTeachers();
      await fetchTelemetry();
      showSuccess(data.message || `Deleted ${collectionName}/${docId} from Cloud Firestore.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete document from Firebase.');
    } finally {
      setFirebaseLoading(false);
    }
  };

  const handleClaimDeveloperAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const cleanUser = setupUsername.trim() || 'proxonline26';
    const candidate = password.trim();
    if (candidate.length < 8) {
      setErrorMsg('Choose a developer passphrase of at least 8 characters.');
      return;
    }
    if (candidate !== confirmPassword.trim()) {
      setErrorMsg('Passphrases do not match.');
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/developer/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password: candidate }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.developerToken) {
        setDevToken(data.developerToken);
        setDevAdminUsername(data.adminUsername || cleanUser);
        setDevSetupRequired(false);
        setPassword('');
        setConfirmPassword('');
        setIsAuthenticated(true);
        showSuccess(`Permanent default dev admin set to ${data.adminUsername || cleanUser}.`);
        fetchTelemetry(data.developerToken);
        loadTeachers(data.developerToken);
      } else {
        if (res.status === 409) {
          setDevSetupRequired(false);
        }
        setErrorMsg(data?.error || 'Could not claim developer admin account.');
      }
    } catch {
      setErrorMsg('Could not reach server to save developer admin credentials.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const candidate = password.trim();
    if (!candidate) {
      setErrorMsg('Please enter the developer passphrase.');
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch('/api/developer/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: devAdminUsername, password: candidate })
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const token = typeof data.developerToken === 'string' ? data.developerToken : '';
        if (!token) {
          setErrorMsg('Developer session token was not issued.');
          return;
        }
        if (typeof data.adminUsername === 'string' && data.adminUsername.trim()) {
          setDevAdminUsername(data.adminUsername.trim());
        }
        setDevToken(token);
        setPassword('');
        setIsAuthenticated(true);
        fetchTelemetry(token);
        loadTeachers(token);
      } else {
        const errData = await res.json().catch(() => ({}));
        if (errData?.setupRequired) {
          setDevSetupRequired(true);
        }
        setErrorMsg(errData?.error || 'Incorrect developer password.');
      }
    } catch {
      setErrorMsg('Could not verify developer credentials with server.');
    } finally {
      setIsLoading(false);
    }
  };

  // Releases & Preservation Loaders + Handlers
  const loadDeveloperReleases = async () => {
    setReleasesLoading(true);
    try {
      const res = await fetch('/api/developer/releases', { headers: devHeaders(false) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load releases');
      setReleasesList(Array.isArray(data.releases) ? data.releases : []);
      setReleaseAckStats(data.ackStats || {});
      setReleaseValidations(data.validations || {});
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load developer release ledger.');
    } finally {
      setReleasesLoading(false);
    }
  };

  const loadPreservationOverview = async () => {
    setPreservationLoading(true);
    try {
      const res = await fetch('/api/developer/preservation/overview', { headers: devHeaders(false) });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load preservation state');
      setPreservationData({
        schemaState: data.schemaState,
        migrationRegistry: Array.isArray(data.migrationRegistry) ? data.migrationRegistry : [],
        migrationHistory: Array.isArray(data.migrationHistory) ? data.migrationHistory : [],
        backups: Array.isArray(data.backups) ? data.backups : [],
        recoveryLogs: Array.isArray(data.recoveryLogs) ? data.recoveryLogs : [],
        integrityReport: data.integrityReport,
        protectedCollections: Array.isArray(data.protectedCollections) ? data.protectedCollections : [],
      });
      const firstVerified = (data.backups || []).find((b: BackupMetadata) => b.verified);
      if (firstVerified && !rollbackBackupSelection) {
        setRollbackBackupSelection(firstVerified.backupId);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load preservation & backup console.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const splitLines = (txt: string) =>
    txt
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

  const handleSaveReleaseDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setReleasesLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/releases', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          release: {
            id: releaseForm.id.trim().toUpperCase(),
            version: releaseForm.version.trim(),
            versionName: releaseForm.versionName.trim(),
            buildNumber: parseInt(releaseForm.buildNumber, 10) || CURRENT_BUILD_NUMBER + 1,
            channel: releaseForm.channel,
            description: releaseForm.description.trim(),
            whyNecessary: releaseForm.whyNecessary.trim(),
            whatChangedSummary: releaseForm.whatChangedSummary.trim(),
            dataImpactNote: releaseForm.dataImpactNote.trim(),
            newFeatures: splitLines(releaseForm.newFeaturesText),
            improvements: splitLines(releaseForm.improvementsText),
            bugFixes: splitLines(releaseForm.bugFixesText),
            securityUpdates: splitLines(releaseForm.securityUpdatesText),
            performanceImprovements: splitLines(releaseForm.performanceText),
            knownIssues: splitLines(releaseForm.knownIssuesText),
            userActionRequired: releaseForm.userActionRequired,
            existingDataAffected: releaseForm.existingDataAffected,
            compatibility: {
              minClientVersion: '3.0.0',
              minSchemaVersion: 1,
              targetSchemaVersion: parseInt(releaseForm.targetSchemaVersion, 10) || CURRENT_SCHEMA_VERSION,
              targetMigrationVersion: parseInt(releaseForm.targetMigrationVersion, 10) || CURRENT_MIGRATION_VERSION,
              backwardCompatible: true,
            },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not save release draft');
      setReleaseFormOpen(false);
      await loadDeveloperReleases();
      showSuccess(`Saved release ${data.release?.id || ''} to release registry.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save release draft.');
    } finally {
      setReleasesLoading(false);
    }
  };

  const handleStartEditRelease = (rel: ReleaseRecord) => {
    setReleaseForm({
      id: rel.id,
      version: rel.version,
      versionName: rel.versionName,
      buildNumber: String(rel.buildNumber),
      channel: rel.channel,
      description: rel.description || '',
      whyNecessary: rel.whyNecessary || '',
      whatChangedSummary: rel.whatChangedSummary || '',
      dataImpactNote: rel.dataImpactNote || '',
      newFeaturesText: (rel.newFeatures || []).join('\n'),
      improvementsText: (rel.improvements || []).join('\n'),
      bugFixesText: (rel.bugFixes || []).join('\n'),
      securityUpdatesText: (rel.securityUpdates || []).join('\n'),
      performanceText: (rel.performanceImprovements || []).join('\n'),
      knownIssuesText: (rel.knownIssues || []).join('\n'),
      targetSchemaVersion: String(rel.compatibility?.targetSchemaVersion ?? CURRENT_SCHEMA_VERSION),
      targetMigrationVersion: String(rel.compatibility?.targetMigrationVersion ?? CURRENT_MIGRATION_VERSION),
      userActionRequired: Boolean(rel.userActionRequired),
      existingDataAffected: Boolean(rel.existingDataAffected),
    });
    setReleaseFormOpen(true);
  };

  const handleReleaseTransition = async (
    releaseId: string,
    targetStatus: ReleaseStatus,
    restoreBackupId?: string
  ) => {
    setReleasesLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/developer/releases/${encodeURIComponent(releaseId)}/transition`, {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ targetStatus, restoreBackupId: restoreBackupId || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to transition release');
      setConfirmRollbackReleaseId(null);
      await Promise.all([loadDeveloperReleases(), loadPreservationOverview()]);
      if (restoreBackupId) {
        await storage.fetchLatestFromApi(true);
      }
      showSuccess(`Release ${releaseId} moved to ${targetStatus}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Release status transition failed.');
    } finally {
      setReleasesLoading(false);
    }
  };

  const handlePublishRelease = async (releaseId: string) => {
    setReleasesLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/developer/releases/${encodeURIComponent(releaseId)}/publish`, {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Release publication aborted');
      setConfirmPublishReleaseId(null);
      await Promise.all([loadDeveloperReleases(), loadPreservationOverview()]);
      showSuccess(
        `Published ${data.release?.versionName || ''} ${data.release?.version || ''} after verified checkpoint ${data.preUpdateBackup?.backupId || ''}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not publish release.');
    } finally {
      setReleasesLoading(false);
    }
  };

  const handleCreateVerifiedBackup = async () => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/backups/create', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          reason: 'MANUAL',
          note: newBackupNote.trim() || 'Manual Developer Vault Checkpoint',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Backup creation failed');
      setNewBackupNote('');
      await loadPreservationOverview();
      showSuccess(`Encrypted & SHA-256 verified backup created: ${data.backup?.backupId}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create encrypted backup.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/developer/backups/${encodeURIComponent(backupId)}/verify`, {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      setBackupVerifyMap(prev => ({
        ...prev,
        [backupId]: { valid: Boolean(data.verified), errors: Array.isArray(data.errors) ? data.errors : [] },
      }));
      await loadPreservationOverview();
      if (data.verified) {
        showSuccess(`Backup ${backupId} verified cleanly (AES-256-GCM + SHA-256).`);
      } else {
        setErrorMsg(`Backup ${backupId} failed verification: ${(data.errors || []).join(', ')}`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to verify backup.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const handleRestoreStoredBackup = async (backupId: string) => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`/api/developer/backups/${encodeURIComponent(backupId)}/restore`, {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Restore aborted');
      setConfirmRestoreBackupId(null);
      await storage.fetchLatestFromApi(true);
      await Promise.all([loadPreservationOverview(), loadTeachers(), fetchTelemetry()]);
      showSuccess(
        `Restored backup ${backupId}. Pre-restore safety checkpoint saved as ${data.preRestoreBackupId || 'verified checkpoint'}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to restore from backup.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const handleRunPendingMigrations = async () => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/migrations/run', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Migration execution failed');
      await storage.fetchLatestFromApi(true);
      await loadPreservationOverview();
      const count = Array.isArray(data.executedEntries) ? data.executedEntries.length : 0;
      showSuccess(
        count === 0
          ? 'Schema and migrations are already completely up to date.'
          : `Applied ${count} sequential migration(s) with pre-migration verified backup.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Sequential migration failed cleanly without data loss.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const handleDeepIntegrityScan = async () => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/integrity/scan', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Integrity scan failed');
      await loadPreservationOverview();
      showSuccess(
        data.report?.status === 'HEALTHY'
          ? 'Deep integrity check passed with zero issues.'
          : `Integrity scan completed with ${data.report?.issues?.length || 0} item(s).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to run integrity check.');
    } finally {
      setPreservationLoading(false);
    }
  };

  const handleSafeIntegrityRepair = async (
    action: 'BACKFILL_SETTINGS' | 'CLEAR_ORPHANED_TEACHERS' | 'CLEAN_STREAM_VIOLATIONS' | 'CLEAR_MARKED_TEST_RECORDS'
  ) => {
    setPreservationLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/integrity/repair', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Repair action failed');
      await storage.fetchLatestFromApi(true);
      await Promise.all([loadPreservationOverview(), loadTeachers(), fetchTelemetry()]);
      showSuccess(
        `Repair ${action} applied (${data.affectedCount ?? 0} update(s)). Pre-repair backup: ${data.preRepairBackupId || 'saved'}.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to apply safe integrity repair.');
    } finally {
      setPreservationLoading(false);
    }
  };

  // System Integrity Scan
  const handleScanIntegrity = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/scan-integrity', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Integrity scan failed');
      setIntegrityReport(data);
      showSuccess(
        data.healthy
          ? 'System integrity audit passed with zero critical issues.'
          : `Integrity audit detected ${data.issues.length} item(s) to review.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to run system integrity scan.');
    } finally {
      setIsLoading(false);
    }
  };

  // Purge Fake / Test Teachers
  const handlePurgeFakeTeachers = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/purge-fake-teachers', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Purge failed');
      await storage.fetchLatestFromApi(true);
      await loadTeachers();
      await fetchTelemetry();
      if (integrityReport) await handleScanIntegrity();
      showSuccess(data.message || 'Fake/test teacher accounts purged.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to purge fake teachers.');
    } finally {
      setIsLoading(false);
    }
  };

  // Clean Stream Violations
  const handleFixStreamViolations = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/fix-stream-violations', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to apply stream fix');
      await storage.fetchLatestFromApi(true);
      await fetchTelemetry();
      showSuccess(data.message || `Removed ${data.cleanedSlots || 0} stream violations.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to clean stream violations.');
    } finally {
      setIsLoading(false);
    }
  };

  // Purge Orphaned Teachers
  const handlePurgeOrphanedTeachers = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/purge-orphaned-teachers', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to purge orphaned teachers');
      await storage.fetchLatestFromApi(true);
      await fetchTelemetry();
      showSuccess(data.message || `Purged ${data.purgedCount || 0} ghost teacher slot assignments.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to purge orphaned teachers.');
    } finally {
      setIsLoading(false);
    }
  };

  // Selective Purge
  type SelectivePurgeTarget =
    | 'timetable'
    | 'teachers'
    | 'logs'
    | 'draft'
    | 'requests'
    | 'chat'
    | 'absences'
    | 'requests_only'
    | 'notifications'
    | 'audit_logs'
    | 'history'
    | 'all_app_activity';

  const loadCleanupItems = async () => {
    setCleanupLoading(true);
    try {
      const res = await fetch('/api/developer/cleanup-items', {
        headers: devHeaders(false),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.counts) setCleanupCounts(data.counts);
        if (data.items) setCleanupItems(data.items);
      }
    } catch {
      // ignore transient error
    } finally {
      setCleanupLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && isAuthenticated && activeTab === 'ACTIONS') {
      loadCleanupItems();
    }
  }, [isOpen, isAuthenticated, activeTab]);

  const handleDeleteCleanupRecord = async (key: CleanupCollectionKey, id: string) => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/delete-record', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ key, id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Delete failed');
      await storage.fetchLatestFromApi(true);
      await loadCleanupItems();
      showSuccess('Deleted item without affecting your timetable.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete record.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectivePurge = async (target: SelectivePurgeTarget) => {
    setIsLoading(true);
    setErrorMsg('');
    setConfirmCleanupTarget(null);
    try {
      const res = await fetch('/api/developer/selective-purge', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ target }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Purge failed');
      await storage.fetchLatestFromApi(true);
      await loadTeachers();
      await fetchTelemetry();
      await loadCleanupItems();
      const friendlyNames: Record<SelectivePurgeTarget, string> = {
        timetable: 'published timetable',
        draft: 'draft timetable',
        teachers: 'teachers list',
        requests: 'requests & absences',
        logs: 'logs, chat & notifications',
        chat: 'Staff Room messages',
        absences: 'Absences & Substitute records',
        requests_only: 'Requests & Swap tickets',
        notifications: 'Inbox notifications',
        audit_logs: 'Audit & Generation logs',
        history: 'revision history snapshots',
        all_app_activity: 'all activity data (timetable kept safe)',
      };
      showSuccess(`Cleared ${friendlyNames[target]}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Selective purge failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Force Sync (Pull or Push)
  const handleForceSync = async (direction: 'pull' | 'push') => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/force-sync', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ direction }),
      });
      if (!res.ok) throw new Error('Sync failed');
      await storage.forceSync();
      await fetchTelemetry();
      await loadTeachers();
      showSuccess(
        direction === 'pull'
          ? 'Pulled authoritative Cloud Firestore state to server.'
          : 'Pushed live server store to Cloud Firestore.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Sync error');
    } finally {
      setIsLoading(false);
    }
  };

  // Download System Backup JSON
  const handleDownloadBackup = async () => {
    try {
      const res = await fetch('/api/sync/store', {
        headers: devHeaders(false),
      });
      if (!res.ok) throw new Error('Backup download rejected by server');
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pentric_backup_${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showSuccess('Backup JSON downloaded successfully.');
    } catch {
      setErrorMsg('Failed to download backup.');
    }
  };

  // Restore Backup
  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoading(true);
    setErrorMsg('');
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const keys = parsed.keys || parsed;
      if (!keys || typeof keys !== 'object') {
        throw new Error('Invalid backup file structure: missing keys payload.');
      }
      const res = await fetch('/api/developer/restore', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ keys }),
      });
      const restoreData = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(restoreData.error || 'Server rejected backup restore payload.');
      await storage.fetchLatestFromApi(true);
      showSuccess('Backup restored to Cloud Firestore with automatic pre-restore checkpoint! Reloading...', 0);
      setTimeout(() => window.location.reload(), 1400);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to restore backup file.');
    } finally {
      setIsLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Factory Reset
  const handleExecuteWipe = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/reset-all', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        await fetch('/api/sync/reset', {
          method: 'POST',
          headers: devHeaders(true),
          body: JSON.stringify({}),
        });
      }
      await storage.resetSystem(devToken);
      showSuccess('All application data wiped from Cloud Firestore. Reloading...', 0);
      if (onSystemResetCompleted) onSystemResetCompleted();
      setTimeout(() => window.location.reload(), 1200);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to complete reset.');
      setIsLoading(false);
    }
  };

  // 1-Click School Handover Preparation (Draft 0, No Published Timetable, 0 Inbox Mails)
  const handlePrepareSchoolReady = async () => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/prepare-school-ready', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          clearTeachers: schoolReadyClearTeachers,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to prepare app for school handover.');
      }
      firebaseDocCacheRef.current.clear();
      setSelectedFirebaseDocKey(null);
      setLoadedDocData(undefined);
      setEditorJson('');
      await storage.fetchLatestFromApi(true);
      await Promise.all([fetchTelemetry(), loadTeachers()]);
      if (firebaseDocs.length > 0) {
        await loadFirebaseExplorer(null, true);
      }
      showSuccess(
        data.message ||
          'App is ready for school handover: Draft 0, no published timetable, 0 inbox mails.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to prepare app for school handover.');
    } finally {
      setIsLoading(false);
    }
  };

  // Faculty Actions
  const handleTeacherAction = async (
    teacherId: string,
    action: 'APPROVE' | 'REJECT' | 'RESET_ONBOARDING' | 'SET_PASSWORD' | 'DELETE',
    extra?: { newPassword?: string; reason?: string }
  ) => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/teacher-action', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({
          teacherId,
          action,
          ...extra,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Teacher action failed');
      await storage.fetchLatestFromApi(true);
      await loadTeachers();
      await fetchTelemetry();
      setPasswordEditTeacherId(null);
      setNewTeacherPassword('');
      setConfirmDeleteTeacherId(null);
      showSuccess(data.message || 'Faculty record updated.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update faculty record.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegenerateRecoveryCode = async (teacherId: string) => {
    try {
      const res = await fetch('/api/developer/regenerate-recovery-code', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ teacherId }),
      });
      if (res.ok) {
        const data = await res.json();
        setTeachersList(prev =>
          prev.map(t => (t.id === teacherId ? { ...t, recoveryCode: data.recoveryCode } : t))
        );
        showSuccess(`New recovery code generated: ${data.recoveryCode}`);
        return;
      }
    } catch {}
    setErrorMsg('Failed to regenerate recovery code on server.');
  };

  const handleRegenerateAdminRecoveryCode = async (adminId: string) => {
    try {
      const res = await fetch('/api/developer/regenerate-recovery-code', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ adminId }),
      });
      if (res.ok) {
        const data = await res.json();
        setAdminsList(prev =>
          prev.map(a => (a.id === adminId ? { ...a, recoveryCode: data.recoveryCode } : a))
        );
        showSuccess(`New admin recovery key generated: ${data.recoveryCode}`);
        return;
      }
    } catch {}
    setErrorMsg('Failed to regenerate admin recovery key on server.');
  };

  // Email Diagnostic & OTPs
  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testEmailTarget.trim()) return;
    setIsLoading(true);
    setEmailDiagnosticResult(null);
    setErrorMsg('');
    try {
      const res = await fetch('/api/developer/test-email', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ toEmail: testEmailTarget.trim() }),
      });
      const data = await res.json();
      if (data.success) {
        setEmailDiagnosticResult({
          success: true,
          message: `Dispatched successfully via ${data.transport || 'Email Transport'} (${data.sender || 'configured sender'}).`,
        });
      } else {
        setEmailDiagnosticResult({
          success: false,
          message: data.error || 'Server could not deliver the test email.',
        });
      }
    } catch (err: any) {
      setEmailDiagnosticResult({
        success: false,
        message: err?.message || 'Request failed.',
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeletePendingVerification = async (email: string) => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/developer/delete-pending-verification', {
        method: 'POST',
        headers: devHeaders(true),
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setPendingVerifications(prev => prev.filter(p => p.email !== email));
        fetchTelemetry();
        showSuccess(`Cleared pending OTP verification for ${email}.`);
      }
    } catch {
      setErrorMsg('Failed to remove pending verification.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  const filteredTeachers = teachersList.filter(t => {
    const matchesSearch =
      !teacherSearch ||
      (t.name || '').toLowerCase().includes(teacherSearch.toLowerCase()) ||
      (t.username || '').toLowerCase().includes(teacherSearch.toLowerCase()) ||
      (t.contactEmail || '').toLowerCase().includes(teacherSearch.toLowerCase());
    if (!matchesSearch) return false;
    if (facultyFilter === 'PENDING') return !t.isApproved && t.approvalStatus !== 'REJECTED';
    if (facultyFilter === 'APPROVED') return t.isApproved !== false;
    return true;
  });

  const activeStoreKeyObj = storeKeys.find(k => k.key === selectedStoreKey) || storeKeys[0] || null;

  const filteredFirebaseDocs = firebaseDocs.filter(d => {
    if (firebaseCollectionFilter !== 'ALL' && d.collection !== firebaseCollectionFilter) return false;
    if (!firebaseSearch.trim()) return true;
    const q = firebaseSearch.trim().toLowerCase();
    return d.id.toLowerCase().includes(q) || d.collection.toLowerCase().includes(q);
  });

  const activeFirebaseDoc =
    !isNewDocMode && selectedFirebaseDocKey
      ? firebaseDocs.find(d => `${d.collection}/${d.id}` === selectedFirebaseDocKey) || null
      : null;

  const totalFirebaseBytes = Object.values(firebaseCollectionStats).reduce((acc, s) => acc + (s?.totalBytes || 0), 0);

  return (
    <div className="fixed inset-0 z-[999999] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150">
      <div
        className={`studio-popover rounded-2xl sm:rounded-3xl w-full ${
          isAuthenticated ? 'max-w-5xl' : 'max-w-lg'
        } overflow-hidden flex flex-col max-h-[92dvh] transition-all`}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/70">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-blue-600/25">
              <Lock size={17} />
            </div>
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <span>Developer Maintenance Console</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Admin: {devAdminUsername} · Release lifecycle, data preservation, live Firestore editor · {CURRENT_VERSION_NAME} {CURRENT_APP_VERSION}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close developer console"
            className="studio-btn-ghost w-9 h-9 rounded-xl flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>

        {/* Auth Gate */}
        {!isAuthenticated ? (
          devSetupRequired && devStatusLoaded ? (
            <form onSubmit={handleClaimDeveloperAdmin} className="p-6 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Claim the permanent default developer admin account for this app. Your passphrase is hashed on the server and saved securely so it survives resets and restarts.
              </p>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 block">
                  Default Developer Admin Username
                </label>
                <input
                  type="text"
                  value={setupUsername}
                  onChange={e => setSetupUsername(e.target.value)}
                  placeholder="proxonline26"
                  className="studio-input w-full px-3.5 py-2.5 rounded-xl text-sm outline-none font-mono"
                />
              </div>

              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Create developer passphrase (min. 8 characters)"
                  autoFocus
                  className="studio-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Confirm developer passphrase"
                className="studio-input w-full px-3.5 py-2.5 rounded-xl text-sm outline-none"
              />

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200/80 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-medium flex items-center gap-2">
                  <AlertTriangle size={14} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="studio-btn-ghost px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="studio-btn-primary px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-60"
                >
                  {isLoading ? 'Saving...' : 'Claim Dev Admin'}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleVerify} className="p-6 space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Sign in as <span className="font-semibold text-slate-900 dark:text-slate-100">{devAdminUsername}</span> using your developer passphrase to unlock maintenance, account overrides, email diagnostics, and Firestore inspector tools.
              </p>

              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Developer passphrase"
                  autoFocus
                  className="studio-input w-full px-3.5 py-2.5 pr-10 rounded-xl text-sm outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50/90 dark:bg-rose-950/50 border border-rose-200/80 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-xs font-medium flex items-center gap-2">
                  <AlertTriangle size={14} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="studio-btn-ghost px-4 py-2 rounded-xl text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isLoading}
                  className="studio-btn-primary px-5 py-2 rounded-xl text-xs font-bold disabled:opacity-60"
                >
                  {isLoading ? 'Verifying...' : 'Unlock Console'}
                </button>
              </div>
            </form>
          )
        ) : (
          <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-5 custom-scrollbar bg-slate-50/40 dark:bg-slate-950/40">
            {/* Navigation Tabs */}
            <div className="studio-segmented grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5 p-1.5 rounded-2xl">
              <button
                onClick={() => {
                  setActiveTab('FIREBASE');
                  if (firebaseDocs.length === 0) {
                    loadFirebaseExplorer();
                  }
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'FIREBASE' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <HardDrive size={13} />
                <span>Firebase DB{firebaseDocs.length > 0 ? ` (${firebaseDocs.length})` : ''}</span>
              </button>
              <button
                onClick={() => setActiveTab('ACTIONS')}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'ACTIONS' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Activity size={13} />
                <span>Tools</span>
              </button>
              <button
                onClick={() => {
                  setActiveTab('RELEASES');
                  loadDeveloperReleases();
                  loadPreservationOverview();
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'RELEASES' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <History size={13} />
                <span>Releases</span>
              </button>
              <button
                onClick={() => {
                  setActiveTab('PRESERVATION');
                  loadPreservationOverview();
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'PRESERVATION' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Shield size={13} />
                <span>Preservation</span>
              </button>
              <button
                onClick={() => {
                  setActiveTab('FACULTY');
                  loadTeachers();
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'FACULTY' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Users size={13} />
                <span>Faculty ({teachersList.length})</span>
              </button>
              <button
                onClick={() => {
                  setActiveTab('EMAIL');
                  loadTeachers();
                  fetchTelemetry();
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'EMAIL' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Mail size={13} />
                <span>Email &amp; OTPs</span>
              </button>
              <button
                onClick={() => setActiveTab('DIAGNOSTICS')}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'DIAGNOSTICS' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Radio size={13} />
                <span>Sync</span>
              </button>
              <button
                onClick={() => {
                  setActiveTab('TELEMETRY');
                  fetchTelemetry();
                  loadStoreKeys();
                }}
                className={`py-2 px-2.5 rounded-xl text-xs font-semibold transition flex items-center justify-center gap-1.5 whitespace-nowrap ${
                  activeTab === 'TELEMETRY' ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Database size={13} />
                <span>Telemetry</span>
              </button>
            </div>

            {successMsg && (
              <div className="p-3.5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70 text-xs font-medium flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{successMsg}</span>
                </div>
                <button onClick={() => setSuccessMsg('')} className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200">
                  <X size={14} />
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="p-3.5 rounded-2xl bg-rose-50/90 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70 text-xs font-medium flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                <button onClick={() => setErrorMsg('')} className="text-rose-600 dark:text-rose-400 hover:text-rose-800 dark:hover:text-rose-200">
                  <X size={14} />
                </button>
              </div>
            )}

            {/* TAB 0: FULL LIVE FIREBASE STORAGE / FIRESTORE EXPLORER & EDITOR */}
            {activeTab === 'FIREBASE' && (
              <div className="space-y-4">
                {/* Summary & Top Controls */}
                <div className="studio-bento p-4 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <HardDrive size={16} className="text-blue-600 dark:text-blue-400" />
                        <span>Live Firebase Firestore Browser &amp; Editor</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                        Project: {firebaseMeta?.projectId || 'ota-smart-timetable'} · Docs: {firebaseDocs.length} · Size:{' '}
                        {(totalFirebaseBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        onClick={() => loadFirebaseExplorer(selectedFirebaseDocKey, true)}
                        disabled={firebaseLoading}
                        className="studio-btn-ghost px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <RefreshCw size={13} className={firebaseLoading ? 'animate-spin' : ''} />
                        <span>Refresh from Firebase</span>
                      </button>
                      <button
                        onClick={handleStartNewDoc}
                        className="studio-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Plus size={14} />
                        <span>New Document</span>
                      </button>
                    </div>
                  </div>

                  {/* Collection Filters + Search */}
                  <div className="flex flex-col md:flex-row md:items-center gap-2 pt-2.5 border-t border-slate-200/60 dark:border-slate-800/60">
                    <div className="studio-segmented flex flex-wrap items-center gap-1 p-1">
                      {(
                        [
                          { id: 'ALL', label: `All (${firebaseDocs.length})` },
                          {
                            id: 'ota_app_store',
                            label: `ota_app_store (${firebaseCollectionStats['ota_app_store']?.count ?? 0})`,
                          },
                          {
                            id: 'schools',
                            label: `schools (${firebaseCollectionStats['schools']?.count ?? 0})`,
                          },
                          {
                            id: 'ota_sync_diagnostics',
                            label: `ota_sync_diagnostics (${firebaseCollectionStats['ota_sync_diagnostics']?.count ?? 0})`,
                          },
                        ] as const
                      ).map(col => (
                        <button
                          key={col.id}
                          onClick={() => setFirebaseCollectionFilter(col.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition whitespace-nowrap ${
                            firebaseCollectionFilter === col.id
                              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {col.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative flex-1 min-w-[180px]">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
                      <input
                        type="text"
                        value={firebaseSearch}
                        onChange={e => setFirebaseSearch(e.target.value)}
                        placeholder="Filter document IDs..."
                        className="studio-input w-full pl-8 pr-3 py-2 rounded-xl text-xs outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Master-Detail Split Browser + JSON Editor */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  {/* Left Document List */}
                  <div className="lg:col-span-4 studio-bento rounded-2xl overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-200/70 dark:border-slate-800/70 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                      <span className="flex items-center gap-1.5">
                        <FolderOpen size={14} className="text-blue-600 dark:text-blue-400" />
                        <span>Documents ({filteredFirebaseDocs.length})</span>
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">Live Firestore</span>
                    </div>
                    <div className="max-h-[450px] overflow-y-auto divide-y divide-slate-200/60 dark:divide-slate-800/60 custom-scrollbar">
                      {firebaseLoading && firebaseDocs.length === 0 ? (
                        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                          <Loader2 size={15} className="animate-spin text-blue-600 dark:text-blue-400" />
                          <span>Loading Firestore documents...</span>
                        </div>
                      ) : filteredFirebaseDocs.length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          No Firestore documents match this filter.
                        </div>
                      ) : (
                        filteredFirebaseDocs.map(docItem => {
                          const docKey = `${docItem.collection}/${docItem.id}`;
                          const isSelected = !isNewDocMode && selectedFirebaseDocKey === docKey;
                          return (
                            <button
                              key={docKey}
                              onClick={() => handleSelectFirebaseDoc(docItem)}
                              className={`w-full text-left px-3.5 py-2.5 transition flex flex-col gap-0.5 ${
                                isSelected ? 'bg-blue-50/90 dark:bg-blue-950/50 border-r-2 border-blue-600' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/60'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={`font-mono text-xs font-bold truncate ${isSelected ? 'text-blue-700 dark:text-blue-300' : 'text-slate-900 dark:text-slate-100'}`}>
                                  {docItem.id}
                                </span>
                                <span className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400 shrink-0">
                                  {(docItem.bytes / 1024).toFixed(1)} KB
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                <span className="truncate">{docItem.collection}</span>
                                <span className="shrink-0 tabular-nums">
                                  {docItem.itemCount} {docItem.itemCount === 1 ? 'item' : 'items'}
                                </span>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Right Live JSON Editor */}
                  <div className="lg:col-span-8 studio-bento rounded-2xl overflow-hidden flex flex-col">
                    <div className="px-4 py-3 border-b border-slate-200/70 dark:border-slate-800/70 bg-slate-50/70 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
                      {isNewDocMode ? (
                        <div className="flex flex-wrap items-center gap-2 w-full">
                          <span className="text-xs font-bold text-blue-700 dark:text-blue-400">Create New Doc:</span>
                          <select
                            value={newDocCollection}
                            onChange={e => setNewDocCollection(e.target.value as any)}
                            className="studio-input px-2.5 py-1.5 rounded-xl text-xs font-mono font-semibold outline-none"
                          >
                            <option value="ota_app_store">ota_app_store</option>
                            <option value="schools">schools</option>
                            <option value="ota_sync_diagnostics">ota_sync_diagnostics</option>
                          </select>
                          <input
                            type="text"
                            value={newDocId}
                            onChange={e => setNewDocId(e.target.value)}
                            placeholder="Document ID (letters, numbers, _ or -)"
                            className="studio-input flex-1 min-w-[180px] px-3 py-1.5 rounded-xl text-xs font-mono outline-none"
                          />
                        </div>
                      ) : activeFirebaseDoc ? (
                        <div className="min-w-0">
                          <div className="text-xs font-mono font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
                            <Code2 size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />
                            <span>
                              {activeFirebaseDoc.collection} / {activeFirebaseDoc.id}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                            {(activeFirebaseDoc.bytes / 1024).toFixed(2)} KB ·{' '}
                            {activeFirebaseDoc.updatedAt
                              ? `Updated ${new Date(activeFirebaseDoc.updatedAt).toLocaleString()}`
                              : 'Timestamp not set'}
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs text-slate-500 dark:text-slate-400">Select a Firestore document or click "New Document"</div>
                      )}
                    </div>

                    {activeFirebaseDoc?.id === 'ota_server_vault_v1' && (
                      <div className="px-4 py-2 bg-amber-50/90 dark:bg-amber-950/40 border-b border-amber-200/80 dark:border-amber-800/70 text-[11px] text-amber-900 dark:text-amber-200 font-medium">
                        Note: <span className="font-mono font-bold">ota_server_vault_v1</span> holds AES-encrypted credential hashes. Edit carefully.
                      </div>
                    )}

                    <div className="p-3 bg-[#020617] relative min-h-[330px] flex flex-col">
                      {firebaseDocLoading ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-sky-200 gap-2.5 py-12">
                          <Loader2 size={22} className="animate-spin text-sky-400" />
                          <span className="text-xs font-mono">Fetching single document from Cloud Firestore...</span>
                        </div>
                      ) : activeFirebaseDoc && !isNewDocMode && !largeDocExpanded ? (
                        <div className="flex-1 flex flex-col justify-between p-4 text-slate-100 space-y-4">
                          <div className="space-y-2">
                            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-200 text-[11px] font-semibold">
                              <AlertTriangle size={13} />
                              <span>
                                Large Document Safeguard ({(activeFirebaseDoc.bytes / 1024).toFixed(1)} KB) — deferred raw text mount to keep UI instant
                              </span>
                            </div>
                            <div className="text-xs text-slate-300 font-mono leading-relaxed pt-1">
                              {Array.isArray(loadedDocData) ? (
                                <span>Array with {loadedDocData.length} item(s).</span>
                              ) : loadedDocData && typeof loadedDocData === 'object' ? (
                                <span>
                                  Object with {Object.keys(loadedDocData).length} top-level key(s):{' '}
                                  <span className="text-sky-300">
                                    {Object.keys(loadedDocData).slice(0, 12).join(', ')}
                                    {Object.keys(loadedDocData).length > 12 ? ', ...' : ''}
                                  </span>
                                </span>
                              ) : (
                                <span>Primitive payload ready.</span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2">
                            <button
                              type="button"
                              onClick={() => applyLoadedDocToEditor(loadedDocData, activeFirebaseDoc.bytes, true)}
                              className="studio-btn-primary px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                            >
                              <Code2 size={14} />
                              <span>Load Full JSON in Editor ({(activeFirebaseDoc.bytes / 1024).toFixed(0)} KB)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const raw = JSON.stringify(loadedDocData ?? null, null, 2);
                                const blob = new Blob([raw], { type: 'application/json' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `${activeFirebaseDoc.collection}_${activeFirebaseDoc.id}.json`;
                                document.body.appendChild(a);
                                a.click();
                                document.body.removeChild(a);
                                URL.revokeObjectURL(url);
                              }}
                              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-xs font-semibold transition flex items-center gap-1.5"
                            >
                              <Download size={13} />
                              <span>Download JSON</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <textarea
                          value={editorJson}
                          onChange={e => handleEditorJsonChange(e.target.value)}
                          spellCheck={false}
                          placeholder="Select a document to view or edit its live JSON..."
                          disabled={!isNewDocMode && !activeFirebaseDoc}
                          className="w-full h-[330px] bg-[#020617] text-sky-100 font-mono text-xs leading-relaxed outline-none resize-y custom-scrollbar p-2"
                        />
                      )}
                    </div>

                    <div className="px-4 py-3 border-t border-slate-200/70 dark:border-slate-800/70 bg-slate-50/70 dark:bg-slate-800/50 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-medium">
                        {editorJsonError ? (
                          <span className="text-rose-600 dark:text-rose-400 font-semibold">{editorJsonError}</span>
                        ) : editorJson ? (
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Valid JSON ready to save</span>
                        ) : loadedDocData !== undefined && !largeDocExpanded ? (
                          <span className="text-slate-600 dark:text-slate-300 font-medium">Click "Load Full JSON in Editor" to edit inline</span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleFormatEditorJson}
                          disabled={!editorJson || !largeDocExpanded}
                          className="studio-btn-ghost px-3 py-1.5 rounded-xl text-xs font-semibold disabled:opacity-50"
                        >
                          Format JSON
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const textToCopy = editorJson || (loadedDocData !== undefined ? JSON.stringify(loadedDocData, null, 2) : '');
                            if (!textToCopy) return;
                            navigator.clipboard.writeText(textToCopy);
                            setCopiedDocJson(true);
                            setTimeout(() => setCopiedDocJson(false), 2000);
                          }}
                          disabled={!editorJson && loadedDocData === undefined}
                          className="studio-btn-ghost px-3 py-1.5 rounded-xl text-xs font-semibold disabled:opacity-50 flex items-center gap-1"
                        >
                          {copiedDocJson ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
                          <span>{copiedDocJson ? 'Copied' : 'Copy JSON'}</span>
                        </button>
                        {activeFirebaseDoc && !isNewDocMode && (
                          <button
                            type="button"
                            onClick={() => {
                              const raw = editorJson || JSON.stringify(loadedDocData ?? null, null, 2);
                              const blob = new Blob([raw], { type: 'application/json' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `${activeFirebaseDoc.collection}_${activeFirebaseDoc.id}.json`;
                              document.body.appendChild(a);
                              a.click();
                              document.body.removeChild(a);
                              URL.revokeObjectURL(url);
                            }}
                            disabled={loadedDocData === undefined && !editorJson}
                            className="studio-btn-ghost px-3 py-1.5 rounded-xl text-xs font-semibold disabled:opacity-50 flex items-center gap-1"
                          >
                            <Download size={12} />
                            <span>Download</span>
                          </button>
                        )}
                        {activeFirebaseDoc && !isNewDocMode && (
                          <>
                            {confirmDeleteDocKey === `${activeFirebaseDoc.collection}/${activeFirebaseDoc.id}` ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFirebaseDoc(activeFirebaseDoc.collection, activeFirebaseDoc.id)}
                                  disabled={firebaseLoading}
                                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteDocKey(null)}
                                  className="studio-btn-ghost px-2.5 py-1.5 rounded-xl text-xs font-semibold"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDocKey(`${activeFirebaseDoc.collection}/${activeFirebaseDoc.id}`)}
                                className="px-3 py-1.5 bg-rose-50/90 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/50 border border-rose-200/80 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 rounded-xl text-xs font-semibold transition flex items-center gap-1"
                              >
                                <Trash2 size={12} />
                                <span>Delete Doc</span>
                              </button>
                            )}
                          </>
                        )}
                        <button
                          type="button"
                          onClick={handleSaveFirebaseDoc}
                          disabled={firebaseLoading || !!editorJsonError || (!isNewDocMode && (!activeFirebaseDoc || !largeDocExpanded))}
                          className="studio-btn-primary px-4 py-1.5 rounded-xl text-xs font-bold disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {firebaseLoading ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                          <span>Save to Firebase</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 1: TOOLS & INTEGRITY */}
            {activeTab === 'ACTIONS' && (
              <div className="space-y-5">
                {/* 1-Click School Handover Preparation */}
                <div className="studio-bento bg-blue-50/50 dark:bg-blue-950/25 p-5 rounded-2xl border-blue-200/70 dark:border-blue-800/60 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <Sparkles size={16} className="text-blue-600 dark:text-blue-400" />
                        <span>1-Click Prepare App for School Handover</span>
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                        Instantly sets the app + Cloud Firestore to a clean school launch state: resets schedule to{' '}
                        <strong className="text-slate-800 dark:text-slate-100">Draft #0</strong> (no published timetable yet), wipes{' '}
                        <strong className="text-slate-800 dark:text-slate-100">all inbox mails, swap requests, absences, chat &amp; audit logs</strong>,
                        and keeps your classes, curriculum subjects, rooms &amp; school settings intact.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handlePrepareSchoolReady}
                      disabled={isLoading}
                      className="studio-btn-primary px-4 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {isLoading ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                      <span>Set School Ready (1-Click)</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-blue-200/50 dark:border-blue-800/50 text-[11px] text-slate-600 dark:text-slate-400">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none font-medium text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={schoolReadyClearTeachers}
                        onChange={e => setSchoolReadyClearTeachers(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-500"
                      />
                      <span>Also clear all registered teacher accounts (start with 0 teachers)</span>
                    </label>
                    <span className="text-blue-700 dark:text-blue-300 font-semibold">
                      {schoolReadyClearTeachers
                        ? 'Will wipe all teachers + pending signups'
                        : 'Keeps real faculty · purges synthetic test accounts'}
                    </span>
                  </div>
                </div>

                {/* Integrity Scanner */}
                <div className="studio-bento p-5 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <ShieldCheck size={16} className="text-blue-600 dark:text-blue-400" />
                        <span>System Integrity &amp; Fake Account Scanner</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Audits Firestore &amp; timetable for unapproved test accounts, clashes, orphaned slots, and stream issues.
                      </p>
                    </div>
                    <button
                      onClick={handleScanIntegrity}
                      disabled={isLoading}
                      className="studio-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      {isLoading ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                      <span>Scan System Integrity</span>
                    </button>
                  </div>

                  {integrityReport && (
                    <div className="space-y-2.5 pt-2.5 border-t border-slate-200/60 dark:border-slate-800/60">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                        <div className="studio-inset p-2.5 rounded-xl">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Teachers</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 font-mono-num">{integrityReport.summary.teachers}</span>
                        </div>
                        <div className="studio-inset p-2.5 rounded-xl">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Double-Bookings</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 font-mono-num">
                            {integrityReport.summary.teacherDoubleBookings + integrityReport.summary.roomDoubleBookings}
                          </span>
                        </div>
                        <div className="studio-inset p-2.5 rounded-xl">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Orphaned Slots</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 font-mono-num">{integrityReport.summary.orphanedSlots}</span>
                        </div>
                        <div className="studio-inset p-2.5 rounded-xl">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Stream Issues</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 font-mono-num">{integrityReport.summary.streamViolations}</span>
                        </div>
                        <div className="studio-inset p-2.5 rounded-xl">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">Pending Review</span>
                          <span className="font-bold text-slate-900 dark:text-slate-100 font-mono-num">{integrityReport.summary.pendingApprovals}</span>
                        </div>
                      </div>

                      {integrityReport.issues.length === 0 ? (
                        <div className="p-3 bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/70 rounded-xl text-xs font-medium text-emerald-800 dark:text-emerald-300">
                          Zero integrity issues detected across faculty, classes, rooms, and timetable slots.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {integrityReport.issues.map((issue, idx) => (
                            <div
                              key={idx}
                              className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                                issue.severity === 'HIGH'
                                  ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800/70 text-rose-900 dark:text-rose-200'
                                  : issue.severity === 'MEDIUM'
                                    ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                                    : 'bg-blue-50/90 dark:bg-blue-950/40 border-blue-200/80 dark:border-blue-800/70 text-blue-900 dark:text-blue-200'
                              }`}
                            >
                              <div>
                                <span className="font-bold mr-2">[{issue.category}]</span>
                                <span>{issue.message}</span>
                              </div>
                              <span className="font-mono text-[10px] font-bold shrink-0">
                                {issue.severity}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <button
                      onClick={handlePurgeFakeTeachers}
                      disabled={isLoading}
                      className="px-3 py-2.5 rounded-xl border border-rose-200/80 dark:border-rose-800/70 bg-rose-50/80 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-800 dark:text-rose-200 text-xs font-bold transition flex items-center justify-center gap-1.5"
                    >
                      <UserX size={14} />
                      <span>Purge Fake/Test Teachers</span>
                    </button>
                    <button
                      onClick={handleFixStreamViolations}
                      disabled={isLoading}
                      className="px-3 py-2.5 rounded-xl border border-purple-200/80 dark:border-purple-800/70 bg-purple-50/80 dark:bg-purple-950/40 hover:bg-purple-100 dark:hover:bg-purple-900/50 text-purple-900 dark:text-purple-200 text-xs font-bold transition flex items-center justify-center gap-1.5"
                    >
                      <Sparkles size={14} />
                      <span>Clean Stream Violations</span>
                    </button>
                    <button
                      onClick={handlePurgeOrphanedTeachers}
                      disabled={isLoading}
                      className="px-3 py-2.5 rounded-xl border border-blue-200/80 dark:border-blue-800/70 bg-blue-50/80 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/50 text-blue-900 dark:text-blue-200 text-xs font-bold transition flex items-center justify-center gap-1.5"
                    >
                      <Users size={14} />
                      <span>Purge Orphaned Slots</span>
                    </button>
                  </div>
                </div>

                {/* Safe App Cleanup (Never Touches Timetable) */}
                <div className="studio-bento p-5 rounded-2xl space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <label className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
                        Safe App Cleanup (Timetable Protected)
                      </label>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Delete Staff Room messages, absences, requests, inbox notices, or logs without changing your timetable, classes, subjects, or teachers.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={loadCleanupItems}
                        disabled={cleanupLoading}
                        className="studio-btn-ghost px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw size={12} className={cleanupLoading ? 'animate-spin' : ''} />
                        Refresh
                      </button>
                      {confirmCleanupTarget === 'all_app_activity' ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleSelectivePurge('all_app_activity')}
                            disabled={isLoading}
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Confirm Clear All
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmCleanupTarget(null)}
                            className="studio-btn-ghost px-2 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmCleanupTarget('all_app_activity')}
                          disabled={isLoading}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 text-[11px] font-bold hover:bg-rose-100 cursor-pointer"
                        >
                          Clear All Activity
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-Area Clear Buttons with Live Counts */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    {(
                      [
                        { target: 'chat' as const, label: 'Staff Room', count: cleanupCounts.chat },
                        { target: 'absences' as const, label: 'Absences & Subs', count: cleanupCounts.absences },
                        { target: 'requests_only' as const, label: 'Requests', count: cleanupCounts.requests },
                        { target: 'notifications' as const, label: 'Inbox Notices', count: cleanupCounts.notifications },
                        { target: 'audit_logs' as const, label: 'Audit Logs', count: cleanupCounts.auditLogs },
                        { target: 'history' as const, label: 'Rev. History', count: cleanupCounts.history },
                      ]
                    ).map(card => {
                      const isConfirming = confirmCleanupTarget === card.target;
                      return (
                        <div
                          key={card.target}
                          className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 p-2.5 flex flex-col justify-between gap-2"
                        >
                          <div>
                            <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200 truncate">{card.label}</div>
                            <div className="text-lg font-extrabold font-mono text-slate-900 dark:text-white leading-tight">{card.count}</div>
                          </div>
                          {isConfirming ? (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleSelectivePurge(card.target)}
                                disabled={isLoading}
                                className="flex-1 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmCleanupTarget(null)}
                                className="px-1.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCleanupTarget(card.target)}
                              disabled={isLoading || card.count === 0}
                              className="w-full py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 dark:hover:bg-rose-950/50 text-slate-600 dark:text-slate-300 text-[10px] font-bold transition disabled:opacity-40 cursor-pointer"
                            >
                              Clear All
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Browse & Delete Individual Items */}
                  <div className="border-t border-slate-200/70 dark:border-slate-800/70 pt-3 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { key: 'ota_chat_messages' as const, label: `Staff Room (${cleanupCounts.chat})` },
                          { key: 'ota_absences_v1' as const, label: `Absences (${cleanupCounts.absences})` },
                          { key: 'ota_requests_v2' as const, label: `Requests (${cleanupCounts.requests})` },
                          { key: 'ota_notifications_v2' as const, label: `Inbox (${cleanupCounts.notifications})` },
                          { key: 'ota_audit_logs_v1' as const, label: `Audit Logs (${cleanupCounts.auditLogs})` },
                        ]
                      ).map(tab => (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setCleanupTab(tab.key)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            cleanupTab === tab.key
                              ? 'bg-blue-600 text-white shadow-xs'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200/80 dark:border-slate-700/80 divide-y divide-slate-100 dark:divide-slate-800 bg-white/80 dark:bg-slate-900/50 custom-scrollbar">
                      {(cleanupItems[cleanupTab] || []).length === 0 ? (
                        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          No items in this section.
                        </div>
                      ) : (
                        (cleanupItems[cleanupTab] || []).map(item => (
                          <div key={item.id} className="px-3 py-2 flex items-start justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{item.title}</span>
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                                  {item.meta}
                                </span>
                                {item.timestamp > 0 && (
                                  <span className="text-[10px] text-slate-400 font-mono shrink-0">
                                    {new Date(item.timestamp).toLocaleDateString()}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                {item.subtitle || '(No text)'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteCleanupRecord(cleanupTab, item.id)}
                              disabled={isLoading}
                              title="Delete this item"
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition shrink-0 cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* Structural Resets */}
                <div className="studio-bento p-5 rounded-2xl space-y-2.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">Structural Resets (Affects Schedule / Staff)</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <button
                      onClick={() => handleSelectivePurge('timetable')}
                      disabled={isLoading}
                      className="studio-btn-ghost px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <RotateCcw size={13} className="text-blue-600 dark:text-blue-400" />
                      <span>Reset Grid</span>
                    </button>
                    <button
                      onClick={() => handleSelectivePurge('draft')}
                      disabled={isLoading}
                      className="studio-btn-ghost px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <X size={13} className="text-slate-600 dark:text-slate-400" />
                      <span>Discard Draft</span>
                    </button>
                    <button
                      onClick={() => handleSelectivePurge('teachers')}
                      disabled={isLoading}
                      className="studio-btn-ghost px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Trash2 size={13} className="text-amber-600 dark:text-amber-400" />
                      <span>Clear Teachers</span>
                    </button>
                  </div>
                </div>

                {/* Sync, Backup & Restore */}
                <div className="studio-bento p-5 rounded-2xl space-y-2.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">Cloud Firestore Sync &amp; Backup</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      onClick={() => handleForceSync('pull')}
                      disabled={isLoading}
                      className="studio-btn-ghost py-2.5 px-3 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
                      <span>Pull Firestore</span>
                    </button>
                    <button
                      onClick={() => handleForceSync('push')}
                      disabled={isLoading}
                      className="studio-btn-ghost py-2.5 px-3 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5"
                    >
                      <Upload size={13} />
                      <span>Push to Firestore</span>
                    </button>
                    <button
                      onClick={handleDownloadBackup}
                      disabled={isLoading}
                      className="studio-btn-ghost py-2.5 px-3 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5"
                    >
                      <Download size={13} />
                      <span>Download JSON</span>
                    </button>
                    <label className="studio-btn-ghost py-2.5 px-3 font-semibold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer">
                      <Upload size={13} />
                      <span>Restore JSON</span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json"
                        onChange={handleRestoreFile}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* Danger Zone */}
                <div className="p-5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-800/70 space-y-3">
                  <div>
                    <h4 className="font-bold text-sm text-rose-950 dark:text-rose-200 flex items-center gap-1.5">
                      <ShieldAlert size={16} className="text-rose-600 dark:text-rose-400" />
                      <span>Factory Reset System</span>
                    </h4>
                    <p className="text-xs text-rose-800/80 dark:text-rose-300/90 mt-1 leading-relaxed">
                      Wipes all timetables, teachers, requests, and resets Cloud Firestore to a clean institutional baseline.
                    </p>
                  </div>

                  {!confirmWipe ? (
                    <button
                      onClick={() => setConfirmWipe(true)}
                      disabled={isLoading}
                      className="w-full py-2.5 px-4 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-2"
                    >
                      <Trash2 size={14} />
                      <span>Factory Reset System</span>
                    </button>
                  ) : (
                    <div className="space-y-2 pt-2 border-t border-rose-200/70 dark:border-rose-800/70">
                      <p className="text-xs font-bold text-rose-900 dark:text-rose-200">Confirm permanent wipe across all devices?</p>
                      <div className="flex gap-2">
                        <button
                          onClick={handleExecuteWipe}
                          disabled={isLoading}
                          className="flex-1 py-2 bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5"
                        >
                          {isLoading ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                          <span>Yes, Delete Everything</span>
                        </button>
                        <button
                          onClick={() => setConfirmWipe(false)}
                          disabled={isLoading}
                          className="studio-btn-ghost px-4 py-2 font-bold text-xs rounded-xl"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: RELEASE LIFECYCLE MANAGER */}
            {activeTab === 'RELEASES' && (
              <div className="space-y-4">
                <div className="studio-bento p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <History size={16} className="text-blue-600 dark:text-blue-400" />
                      <span>Release Lifecycle &amp; Controlled Rollout</span>
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                      Active: {CURRENT_VERSION_NAME} {CURRENT_APP_VERSION} (Build #{CURRENT_BUILD_NUMBER}) · Schema v{preservationData?.schemaState?.schemaVersion ?? CURRENT_SCHEMA_VERSION} · Migrations v{preservationData?.schemaState?.migrationVersion ?? CURRENT_MIGRATION_VERSION}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => loadDeveloperReleases()}
                      disabled={releasesLoading}
                      className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                    >
                      <RefreshCw size={13} className={releasesLoading ? 'animate-spin' : ''} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReleaseForm({
                          id: `PENTRIC-REL-${CURRENT_BUILD_NUMBER + 1}`,
                          version: '3.3.1',
                          versionName: 'Vanguard Patch',
                          buildNumber: String(CURRENT_BUILD_NUMBER + 1),
                          channel: 'Stable',
                          description: '',
                          whyNecessary: '',
                          whatChangedSummary: '',
                          dataImpactNote: 'No existing data will be deleted or overwritten; verified pre-update backup runs automatically.',
                          newFeaturesText: '',
                          improvementsText: '',
                          bugFixesText: '',
                          securityUpdatesText: '',
                          performanceText: '',
                          knownIssuesText: '',
                          targetSchemaVersion: String(CURRENT_SCHEMA_VERSION),
                          targetMigrationVersion: String(CURRENT_MIGRATION_VERSION),
                          userActionRequired: false,
                          existingDataAffected: false,
                        });
                        setReleaseFormOpen(!releaseFormOpen);
                      }}
                      className="studio-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      <Plus size={14} />
                      <span>{releaseFormOpen ? 'Close Draft Form' : 'New Release Draft'}</span>
                    </button>
                  </div>
                </div>

                {releaseFormOpen && (
                  <form onSubmit={handleSaveReleaseDraft} className="studio-bento p-4 sm:p-5 rounded-2xl space-y-3 border border-blue-200/70 dark:border-blue-800/60">
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                        Draft / Stage Release Manifest
                      </h5>
                      <button
                        type="button"
                        onClick={() => setReleaseFormOpen(false)}
                        className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                      <input
                        type="text"
                        value={releaseForm.id}
                        onChange={e => setReleaseForm(p => ({ ...p, id: e.target.value }))}
                        placeholder="Release ID (PENTRIC-XXX-311)"
                        required
                        className="studio-input px-3 py-2 rounded-xl font-mono outline-none"
                      />
                      <input
                        type="text"
                        value={releaseForm.version}
                        onChange={e => setReleaseForm(p => ({ ...p, version: e.target.value }))}
                        placeholder="SemVer (3.1.1)"
                        required
                        className="studio-input px-3 py-2 rounded-xl font-mono outline-none"
                      />
                      <input
                        type="text"
                        value={releaseForm.versionName}
                        onChange={e => setReleaseForm(p => ({ ...p, versionName: e.target.value }))}
                        placeholder="Version Codename"
                        required
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          min={1}
                          value={releaseForm.buildNumber}
                          onChange={e => setReleaseForm(p => ({ ...p, buildNumber: e.target.value }))}
                          placeholder="Build #"
                          required
                          className="studio-input px-2.5 py-2 rounded-xl font-mono outline-none"
                        />
                        <select
                          value={releaseForm.channel}
                          onChange={e => setReleaseForm(p => ({ ...p, channel: e.target.value as ReleaseChannel }))}
                          className="studio-input px-2 py-2 rounded-xl font-semibold outline-none"
                        >
                          <option value="Stable">Stable</option>
                          <option value="Beta">Beta</option>
                          <option value="Hotfix">Hotfix</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <textarea
                        rows={2}
                        value={releaseForm.description}
                        onChange={e => setReleaseForm(p => ({ ...p, description: e.target.value }))}
                        placeholder="Release summary description"
                        required
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                      <textarea
                        rows={2}
                        value={releaseForm.whyNecessary}
                        onChange={e => setReleaseForm(p => ({ ...p, whyNecessary: e.target.value }))}
                        placeholder="Why this update is necessary"
                        required
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <textarea
                        rows={2}
                        value={releaseForm.newFeaturesText}
                        onChange={e => setReleaseForm(p => ({ ...p, newFeaturesText: e.target.value }))}
                        placeholder="New Features (one per line)"
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                      <textarea
                        rows={2}
                        value={releaseForm.improvementsText}
                        onChange={e => setReleaseForm(p => ({ ...p, improvementsText: e.target.value }))}
                        placeholder="Improvements (one per line)"
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                      <textarea
                        rows={2}
                        value={releaseForm.bugFixesText}
                        onChange={e => setReleaseForm(p => ({ ...p, bugFixesText: e.target.value }))}
                        placeholder="Bug Fixes (one per line)"
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                      <textarea
                        rows={2}
                        value={releaseForm.securityUpdatesText}
                        onChange={e => setReleaseForm(p => ({ ...p, securityUpdatesText: e.target.value }))}
                        placeholder="Security Updates (one per line)"
                        className="studio-input px-3 py-2 rounded-xl outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs items-center">
                      <input
                        type="text"
                        value={releaseForm.dataImpactNote}
                        onChange={e => setReleaseForm(p => ({ ...p, dataImpactNote: e.target.value }))}
                        placeholder="Data impact guarantee note"
                        className="studio-input sm:col-span-2 px-3 py-2 rounded-xl outline-none"
                      />
                      <div className="flex items-center justify-end gap-3">
                        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={releaseForm.existingDataAffected}
                            onChange={e => setReleaseForm(p => ({ ...p, existingDataAffected: e.target.checked }))}
                            className="accent-blue-600"
                          />
                          <span>Migration Required</span>
                        </label>
                        <button
                          type="submit"
                          disabled={releasesLoading}
                          className="studio-btn-primary px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                        >
                          <Save size={13} />
                          <span>Save Draft</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                <div className="space-y-3">
                  {releasesList.map(rel => {
                    const stats = releaseAckStats[rel.id] || { total: 0, dismissed: 0, explored: 0 };
                    const validation = releaseValidations[rel.id];
                    const verifiedBackups = (preservationData?.backups || []).filter(b => b.verified);

                    return (
                      <div key={rel.id} className="studio-bento p-4 rounded-2xl space-y-3 text-xs">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                                {rel.versionName} {rel.version}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {rel.id} · Build #{rel.buildNumber}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${
                                  rel.status === 'PUBLISHED'
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    : rel.status === 'STAGED'
                                      ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                      : rel.status === 'TESTING'
                                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                        : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {rel.status}
                              </span>
                              {rel.isHistoricalIncomplete && (
                                <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-[10px] font-bold uppercase">
                                  Incomplete Historical Baseline
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                              Channel: {rel.channel} · Date: {formatReleaseDate(rel)} · User Acks: {stats.total} ({stats.explored} explored / {stats.dismissed} dismissed)
                            </div>
                          </div>
                        </div>

                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">{rel.description}</p>

                        {validation && validation.errors.length > 0 && (
                          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 space-y-0.5">
                            {validation.errors.map((errLine, idx) => (
                              <div key={idx}>• {errLine}</div>
                            ))}
                          </div>
                        )}

                        {!rel.isHistoricalIncomplete && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/60">
                            {(rel.status === 'DRAFT' || rel.status === 'TESTING' || rel.status === 'STAGED') && (
                              <button
                                type="button"
                                onClick={() => handleStartEditRelease(rel)}
                                className="studio-btn-ghost px-2.5 py-1.5 rounded-xl font-semibold text-[11px]"
                              >
                                Edit Manifest
                              </button>
                            )}
                            {rel.status === 'DRAFT' && (
                              <button
                                type="button"
                                onClick={() => handleReleaseTransition(rel.id, 'TESTING')}
                                disabled={releasesLoading}
                                className="px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold text-[11px]"
                              >
                                Move to Testing
                              </button>
                            )}
                            {rel.status === 'TESTING' && (
                              <button
                                type="button"
                                onClick={() => handleReleaseTransition(rel.id, 'STAGED')}
                                disabled={releasesLoading}
                                className="px-2.5 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 font-semibold text-[11px]"
                              >
                                Stage for Release
                              </button>
                            )}
                            {rel.status === 'STAGED' && (
                              <>
                                {confirmPublishReleaseId === rel.id ? (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handlePublishRelease(rel.id)}
                                      disabled={releasesLoading}
                                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px]"
                                    >
                                      Confirm Safe Publish
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmPublishReleaseId(null)}
                                      className="studio-btn-ghost px-2.5 py-1.5 rounded-xl text-[11px]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmPublishReleaseId(rel.id)}
                                    disabled={releasesLoading}
                                    className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] flex items-center gap-1"
                                  >
                                    <CheckCircle2 size={12} />
                                    <span>Publish Update (Verified Backup + Migrate)</span>
                                  </button>
                                )}
                              </>
                            )}
                            {(rel.status === 'DRAFT' || rel.status === 'TESTING' || rel.status === 'STAGED') && (
                              <button
                                type="button"
                                onClick={() => handleReleaseTransition(rel.id, 'WITHDRAWN')}
                                disabled={releasesLoading}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 font-semibold text-[11px]"
                              >
                                Withdraw
                              </button>
                            )}
                            {rel.status === 'PUBLISHED' && (
                              <>
                                {confirmRollbackReleaseId === rel.id ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <select
                                      value={rollbackBackupSelection}
                                      onChange={e => setRollbackBackupSelection(e.target.value)}
                                      className="studio-input px-2 py-1 rounded-lg text-[11px] font-mono"
                                    >
                                      <option value="">Status-only rollback (no data overwrite)</option>
                                      {verifiedBackups.map(b => (
                                        <option key={b.backupId} value={b.backupId}>
                                          Restore {b.backupId} ({new Date(b.createdAt).toLocaleDateString()})
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => handleReleaseTransition(rel.id, 'ROLLED_BACK', rollbackBackupSelection || undefined)}
                                      disabled={releasesLoading}
                                      className="px-2.5 py-1.5 rounded-xl bg-rose-600 text-white font-bold text-[11px]"
                                    >
                                      Confirm Rollback
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRollbackReleaseId(null)}
                                      className="studio-btn-ghost px-2.5 py-1.5 rounded-xl text-[11px]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRollbackReleaseId(rel.id)}
                                    disabled={releasesLoading}
                                    className="px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold text-[11px] flex items-center gap-1"
                                  >
                                    <RotateCcw size={12} />
                                    <span>Roll Back Release</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB: PERMANENT DATA PRESERVATION, ENCRYPTED BACKUPS & MIGRATIONS */}
            {activeTab === 'PRESERVATION' && (
              <div className="space-y-4">
                {/* Schema & Migration Engine */}
                <div className="studio-bento p-4 sm:p-5 rounded-2xl space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <GitBranch size={16} className="text-blue-600 dark:text-blue-400" />
                        <span>Database Schema &amp; Sequential Migrations</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num mt-0.5">
                        Schema v{preservationData?.schemaState?.schemaVersion ?? CURRENT_SCHEMA_VERSION} · Migration v{preservationData?.schemaState?.migrationVersion ?? CURRENT_MIGRATION_VERSION} · Applied: {(preservationData?.schemaState?.appliedMigrations || []).length}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => loadPreservationOverview()}
                        disabled={preservationLoading}
                        className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5"
                      >
                        <RefreshCw size={13} className={preservationLoading ? 'animate-spin' : ''} />
                        <span>Refresh</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRunPendingMigrations}
                        disabled={preservationLoading}
                        className="studio-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                      >
                        <Layers size={13} />
                        <span>Run Pending Migrations</span>
                      </button>
                    </div>
                  </div>

                  {preservationData && (
                    <div className="space-y-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/60">
                      {preservationData.migrationRegistry.map(mig => {
                        const isApplied = preservationData.schemaState.appliedMigrations.includes(mig.migrationId);
                        return (
                          <div
                            key={mig.migrationId}
                            className="studio-inset p-3 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-bold text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="font-mono text-blue-600 dark:text-blue-400 break-all">{mig.migrationId}</span>
                                <span className="break-words">{mig.name}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                                {mig.description} (v{mig.fromSchemaVersion} → v{mig.toSchemaVersion})
                              </div>
                            </div>
                            <span
                              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase shrink-0 ${
                                isApplied
                                  ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {isApplied ? 'Applied' : 'Pending'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Encrypted Backup & Confirmed Recovery Vault */}
                <div className="studio-bento p-4 sm:p-5 rounded-2xl space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <Shield size={16} className="text-emerald-600 dark:text-emerald-400" />
                        <span>Encrypted Cloud Backups (AES-256-GCM · SHA-256 Verified)</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Protected across updates; restorations auto-create a mandatory pre-restore checkpoint first.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={newBackupNote}
                      onChange={e => setNewBackupNote(e.target.value)}
                      placeholder="Checkpoint label (e.g., Pre-Term Update Snapshot)"
                      className="studio-input flex-1 px-3 py-2 rounded-xl text-xs outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCreateVerifiedBackup}
                      disabled={preservationLoading}
                      className="studio-btn-primary px-4 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      <Save size={13} />
                      <span>Create Verified Backup</span>
                    </button>
                  </div>

                  <div className="space-y-2 max-h-[260px] overflow-y-auto custom-scrollbar pr-1">
                    {(preservationData?.backups || []).length === 0 ? (
                      <div className="studio-inset p-4 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl">
                        No backup checkpoints recorded yet. Click "Create Verified Backup" to snapshot all protected collections.
                      </div>
                    ) : (
                      (preservationData?.backups || []).map(bk => {
                        const verifyStatus = backupVerifyMap[bk.backupId];
                        return (
                          <div key={bk.backupId} className="studio-inset p-3 rounded-xl space-y-2 text-xs">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100 break-all">{bk.backupId}</span>
                                  <span className="px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-[10px] font-bold">
                                    {bk.reason}
                                  </span>
                                  <span
                                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold ${
                                      bk.verified
                                        ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                    }`}
                                  >
                                    {bk.verified ? 'VERIFIED' : 'UNVERIFIED'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num mt-0.5">
                                  {new Date(bk.createdAt).toLocaleString()} · v{bk.appVersion} · {bk.chunkCount} chunk(s) · SHA256: {bk.checksumSha256.slice(0, 12)}…
                                </div>
                                {bk.note && (
                                  <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{bk.note}</div>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleVerifyBackup(bk.backupId)}
                                  disabled={preservationLoading}
                                  className="studio-btn-ghost px-2.5 py-1.5 rounded-xl font-semibold text-[11px]"
                                >
                                  Verify
                                </button>
                                {confirmRestoreBackupId === bk.backupId ? (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleRestoreStoredBackup(bk.backupId)}
                                      disabled={preservationLoading}
                                      className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
                                    >
                                      Confirm Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRestoreBackupId(null)}
                                      className="studio-btn-ghost px-2 py-1.5 rounded-xl text-[11px]"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRestoreBackupId(bk.backupId)}
                                    disabled={preservationLoading}
                                    className="px-2.5 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 font-semibold text-[11px]"
                                  >
                                    Restore
                                  </button>
                                )}
                              </div>
                            </div>
                            {verifyStatus && !verifyStatus.valid && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                Verification error: {verifyStatus.errors.join('; ')}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Deep Integrity Audit & Safe Repairs */}
                <div className="studio-bento p-4 sm:p-5 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                        <ShieldCheck size={16} className="text-blue-600 dark:text-blue-400" />
                        <span>Deep Integrity Audit &amp; Safe Pre-Backed Repairs</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Status: <strong>{preservationData?.integrityReport?.status || 'NOT SCANNED'}</strong> · Repairs automatically create a backup checkpoint first.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleDeepIntegrityScan}
                      disabled={preservationLoading}
                      className="studio-btn-primary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      <Search size={13} />
                      <span>Run Integrity Audit</span>
                    </button>
                  </div>

                  {preservationData?.integrityReport && (
                    <div className="space-y-2">
                      {preservationData.integrityReport.issues.length === 0 ? (
                        <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                          All checked collections and references passed deep integrity verification.
                        </div>
                      ) : (
                        <div className="space-y-1.5 max-h-[180px] overflow-y-auto custom-scrollbar">
                          {preservationData.integrityReport.issues.map(iss => (
                            <div key={iss.id} className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800 text-xs">
                              <span className="font-bold">[{iss.severity}] {iss.category}:</span> {iss.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSafeIntegrityRepair('BACKFILL_SETTINGS')}
                      disabled={preservationLoading}
                      className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      Backfill Missing Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSafeIntegrityRepair('CLEAR_ORPHANED_TEACHERS')}
                      disabled={preservationLoading}
                      className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      Clean Orphaned Refs
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSafeIntegrityRepair('CLEAN_STREAM_VIOLATIONS')}
                      disabled={preservationLoading}
                      className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      Clean Stream Clashes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSafeIntegrityRepair('CLEAR_MARKED_TEST_RECORDS')}
                      disabled={preservationLoading}
                      className="studio-btn-ghost px-3 py-2 rounded-xl text-xs font-semibold"
                    >
                      Purge Marked Test Data
                    </button>
                  </div>
                </div>

                {/* Recovery Logs */}
                {(preservationData?.recoveryLogs || []).length > 0 && (
                  <div className="studio-bento p-4 sm:p-5 rounded-2xl space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Recent Backup, Migration &amp; Recovery Audit Trail
                    </h4>
                    <div className="space-y-1.5 max-h-[180px] overflow-y-auto custom-scrollbar text-xs">
                      {preservationData!.recoveryLogs.slice(0, 20).map(log => (
                        <div key={log.id} className="studio-inset p-2.5 rounded-xl flex items-start justify-between gap-2">
                          <div>
                            <span className="font-mono font-bold text-blue-600 dark:text-blue-400 mr-2">[{log.action}]</span>
                            <span className="text-slate-800 dark:text-slate-200">{log.details}</span>
                          </div>
                          <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                            {new Date(log.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: FACULTY & AUTH */}
            {activeTab === 'FACULTY' && (
              <div className="space-y-4">
                {adminsList.length > 0 && (
                  <div className="studio-bento p-4 sm:p-5 rounded-2xl border-indigo-200/70 dark:border-indigo-800/60 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Key size={14} className="text-indigo-600 dark:text-indigo-400" />
                        <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                          Administrator Recovery Keys
                        </h4>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Use in Forgot Password → Recovery Key
                      </span>
                    </div>
                    <div className="space-y-2">
                      {adminsList.map(a => {
                        const recoveryCode = a.recoveryCode || 'NOT_SET';
                        const isCopied = copiedCodeId === `admin_${a.id}`;
                        const adminEmail = a.adminEmail || a.contactEmail || a.email || 'No email';
                        return (
                          <div
                            key={a.id}
                            className="studio-inset flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl text-xs"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-900 dark:text-slate-100">{a.name}</span>
                                <span className="font-mono text-slate-500 dark:text-slate-400">@{a.username}</span>
                                <span aria-hidden="true" className="text-slate-400">·</span>
                                <span className="text-[11px] font-semibold uppercase text-indigo-600 dark:text-indigo-300">
                                  {a.tier || 'ADMIN'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {adminEmail}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="px-2.5 py-1.5 bg-slate-900 dark:bg-slate-950 text-indigo-200 font-mono font-bold rounded-xl tracking-wider text-[11px] border border-slate-800">
                                {recoveryCode}
                              </div>
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(recoveryCode);
                                  setCopiedCodeId(`admin_${a.id}`);
                                  setTimeout(() => setCopiedCodeId(null), 2000);
                                }}
                                className="studio-btn-ghost p-1.5 rounded-xl"
                                title="Copy Admin Recovery Key"
                              >
                                {isCopied ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={14} />}
                              </button>
                              <button
                                onClick={() => handleRegenerateAdminRecoveryCode(a.id)}
                                className="px-2.5 py-1.5 bg-indigo-50/90 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 border border-indigo-200/80 dark:border-indigo-800/70 text-indigo-800 dark:text-indigo-200 rounded-xl font-semibold text-[11px] transition"
                                title="Regenerate Admin Recovery Key"
                              >
                                New Key
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                    <input
                      type="text"
                      placeholder="Search faculty by name, @username, or email..."
                      value={teacherSearch}
                      onChange={e => setTeacherSearch(e.target.value)}
                      className="studio-input w-full pl-9 pr-3 py-2 rounded-xl text-xs font-medium outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="studio-segmented inline-flex items-center p-1">
                      {(['ALL', 'PENDING', 'APPROVED'] as const).map(f => (
                        <button
                          key={f}
                          onClick={() => setFacultyFilter(f)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                            facultyFilter === f
                              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
                              : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {f === 'ALL' ? 'All' : f === 'PENDING' ? 'Pending' : 'Approved'}
                        </button>
                      ))}
                    </div>
                    <button
                      onClick={() => void loadTeachers()}
                      className="studio-btn-ghost p-2 rounded-xl"
                      title="Refresh Faculty"
                    >
                      <RefreshCw size={14} />
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5 max-h-[400px] overflow-y-auto custom-scrollbar pr-0.5">
                  {filteredTeachers.map(t => {
                    const recoveryCode = t.recoveryCode || 'NOT_SET';
                    const isCopied = copiedCodeId === t.id;
                    const isPending = !t.isApproved && t.approvalStatus !== 'REJECTED';
                    const isEditingPass = passwordEditTeacherId === t.id;
                    const isConfirmingDelete = confirmDeleteTeacherId === t.id;

                    return (
                      <div key={t.id} className="studio-bento p-4 rounded-2xl space-y-3 text-xs">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{t.name}</span>
                              <span className="text-slate-500 dark:text-slate-400 font-mono">@{t.username}</span>
                              <span aria-hidden="true" className="text-slate-400">·</span>
                              <span
                                className={`text-[11px] font-bold uppercase ${
                                  t.isApproved
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : t.approvalStatus === 'REJECTED'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {t.isApproved ? 'Approved' : t.approvalStatus === 'REJECTED' ? 'Rejected' : 'Pending'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono-num">
                              {t.contactEmail ? t.contactEmail : 'No email'} · {t.subjectsTaught?.length || 0} subjects ·{' '}
                              {t.assignedClasses?.length || 0} classes
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="px-2.5 py-1.5 bg-slate-900 dark:bg-slate-950 text-purple-200 font-mono font-bold rounded-xl tracking-wider text-[11px] border border-slate-800">
                              {recoveryCode}
                            </div>
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(recoveryCode);
                                setCopiedCodeId(t.id);
                                setTimeout(() => setCopiedCodeId(null), 2000);
                              }}
                              className="studio-btn-ghost p-1.5 rounded-xl"
                              title="Copy Recovery Code"
                            >
                              {isCopied ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={14} />}
                            </button>
                            <button
                              onClick={() => handleRegenerateRecoveryCode(t.id)}
                              className="px-2.5 py-1.5 bg-purple-50/90 dark:bg-purple-950/40 hover:bg-purple-100 dark:hover:bg-purple-900/50 border border-purple-200/80 dark:border-purple-800/70 text-purple-800 dark:text-purple-200 rounded-xl font-semibold text-[11px] transition"
                              title="Regenerate Recovery Code"
                            >
                              New Code
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-2.5 border-t border-slate-200/60 dark:border-slate-800/60">
                          {!t.isApproved && (
                            <button
                              onClick={() => handleTeacherAction(t.id, 'APPROVE')}
                              disabled={isLoading}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold text-[11px] flex items-center gap-1 transition"
                            >
                              <UserCheck size={13} />
                              <span>Approve</span>
                            </button>
                          )}
                          {isPending && (
                            <button
                              onClick={() => handleTeacherAction(t.id, 'REJECT')}
                              disabled={isLoading}
                              className="px-2.5 py-1.5 bg-amber-50/90 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70 rounded-xl font-semibold text-[11px] flex items-center gap-1 transition"
                            >
                              <UserX size={13} />
                              <span>Reject</span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setPasswordEditTeacherId(isEditingPass ? null : t.id);
                              setNewTeacherPassword('');
                            }}
                            className="studio-btn-ghost px-2.5 py-1.5 rounded-xl font-semibold text-[11px] flex items-center gap-1"
                          >
                            <Key size={12} />
                            <span>Set Password</span>
                          </button>
                          <button
                            onClick={() => handleTeacherAction(t.id, 'RESET_ONBOARDING')}
                            disabled={isLoading}
                            className="studio-btn-ghost px-2.5 py-1.5 rounded-xl font-semibold text-[11px] flex items-center gap-1"
                          >
                            <RotateCcw size={12} />
                            <span>Reset Setup</span>
                          </button>

                          {!isConfirmingDelete ? (
                            <button
                              onClick={() => setConfirmDeleteTeacherId(t.id)}
                              className="ml-auto px-2.5 py-1.5 bg-rose-50/90 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70 rounded-xl font-semibold text-[11px] flex items-center gap-1 transition"
                            >
                              <Trash2 size={12} />
                              <span>Delete</span>
                            </button>
                          ) : (
                            <div className="ml-auto flex items-center gap-1.5">
                              <button
                                onClick={() => handleTeacherAction(t.id, 'DELETE')}
                                disabled={isLoading}
                                className="px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold text-[11px]"
                              >
                                Confirm Delete
                              </button>
                              <button
                                onClick={() => setConfirmDeleteTeacherId(null)}
                                className="studio-btn-ghost px-2.5 py-1.5 rounded-xl font-semibold text-[11px]"
                              >
                                Cancel
                              </button>
                            </div>
                          )}
                        </div>

                        {isEditingPass && (
                          <div className="flex items-center gap-2 pt-2">
                            <input
                              type="text"
                              value={newTeacherPassword}
                              onChange={e => setNewTeacherPassword(e.target.value)}
                              placeholder="Enter new password (min 6 chars)"
                              className="studio-input flex-1 px-3 py-1.5 rounded-xl text-xs outline-none"
                            />
                            <button
                              onClick={() =>
                                handleTeacherAction(t.id, 'SET_PASSWORD', { newPassword: newTeacherPassword })
                              }
                              disabled={isLoading || newTeacherPassword.length < 6}
                              className="studio-btn-primary px-3 py-1.5 disabled:opacity-50 rounded-xl font-bold text-xs"
                            >
                              Save Password
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {filteredTeachers.length === 0 && (
                    <div className="p-8 text-center text-slate-500 dark:text-slate-400 text-xs studio-inset rounded-2xl border-dashed">
                      No faculty members match the current filter.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: EMAIL & REGISTRATION OTPS */}
            {activeTab === 'EMAIL' && (
              <div className="space-y-4">
                <div className="studio-bento p-5 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Email Transport &amp; Delivery Test</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Verify live OTP email dispatch and inspect active sender configuration.
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 text-[11px] font-semibold">
                      <span className={telemetry?.emailConfigured?.resend ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                        Resend: {telemetry?.emailConfigured?.resend ? 'Ready' : 'Unset'}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className={telemetry?.emailConfigured?.smtp ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                        SMTP: {telemetry?.emailConfigured?.smtp ? 'Ready' : 'Unset'}
                      </span>
                    </div>
                  </div>

                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Developer diagnostics account: <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{developerEmail}</span>
                  </div>

                  <form onSubmit={handleSendTestEmail} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="email"
                      value={testEmailTarget}
                      onChange={e => setTestEmailTarget(e.target.value)}
                      placeholder={developerEmail}
                      required
                      className="studio-input flex-1 px-3 py-2 rounded-xl text-xs outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="studio-btn-primary px-4 py-2 rounded-xl text-xs font-bold disabled:opacity-50 flex items-center justify-center gap-1.5 whitespace-nowrap"
                    >
                      {isLoading ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                      <span>Send Test Email</span>
                    </button>
                  </form>

                  {emailDiagnosticResult && (
                    <div
                      className={`p-3 rounded-xl border text-xs font-medium ${
                        emailDiagnosticResult.success
                          ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
                          : 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800/70 text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {emailDiagnosticResult.message}
                    </div>
                  )}
                </div>

                {/* Pending Email Verifications */}
                <div className="studio-bento p-4 sm:p-5 rounded-2xl space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">Pending Registration Verification Codes</h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Active 6-digit OTPs waiting to be confirmed during faculty signup.
                      </p>
                    </div>
                    <button
                      onClick={() => void loadTeachers()}
                      className="studio-btn-ghost px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1"
                    >
                      <RefreshCw size={12} />
                      <span>Refresh</span>
                    </button>
                  </div>

                  {pendingVerifications.length === 0 ? (
                    <div className="studio-inset p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border-dashed">
                      No pending email verification OTPs right now.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {pendingVerifications.map(item => {
                        const minsLeft = Math.max(1, Math.round((item.expiresAt - Date.now()) / 60000));
                        const isCopied = copiedCodeId === `otp_${item.email}`;
                        return (
                          <div
                            key={item.email}
                            className="studio-inset p-3.5 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                          >
                            <div>
                              <div className="font-bold text-slate-900 dark:text-slate-100">
                                {item.name} <span className="font-mono text-slate-500 dark:text-slate-400">@{item.username}</span>
                              </div>
                              <div className="text-slate-600 dark:text-slate-300">{item.email}</div>
                              <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-num">Expires in ~{minsLeft} min</div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="px-3 py-1.5 bg-slate-900 dark:bg-slate-950 text-emerald-300 font-mono font-bold rounded-xl tracking-widest border border-slate-800">
                                {item.code}
                              </span>
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(item.code);
                                  setCopiedCodeId(`otp_${item.email}`);
                                  setTimeout(() => setCopiedCodeId(null), 2000);
                                }}
                                className="studio-btn-ghost p-1.5 rounded-xl"
                                title="Copy OTP"
                              >
                                {isCopied ? <Check size={14} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={14} />}
                              </button>
                              <button
                                onClick={() => handleDeletePendingVerification(item.email)}
                                className="px-2.5 py-1.5 bg-rose-50/90 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/70 rounded-xl font-semibold text-[11px]"
                              >
                                Clear
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 4: SYNC DIAGNOSTICS */}
            {activeTab === 'DIAGNOSTICS' && (
              <div className="space-y-4">
                <div className="p-4 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-800/70 rounded-2xl text-xs text-blue-900 dark:text-blue-200">
                  <div className="font-bold flex items-center gap-1.5 mb-1">
                    <Radio size={14} className="text-blue-600 dark:text-blue-400" />
                    <span>Real-Time Cloud Diagnostics</span>
                  </div>
                  <span>
                    Monitor live multi-device channel pings, network latency, Firestore synchronization state, and inspect recent sync logs.
                  </span>
                </div>
                <div className="studio-bento p-4 rounded-2xl">
                  <SyncDiagnostics />
                </div>
              </div>
            )}

            {/* TAB 5: TELEMETRY & STORE INSPECTOR */}
            {activeTab === 'TELEMETRY' && (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Status</span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 block">{telemetry?.status || 'ONLINE'}</span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Uptime</span>
                    <span className="font-mono-num font-bold text-slate-800 dark:text-slate-100 mt-0.5 block">
                      {telemetry?.uptimeSeconds
                        ? `${Math.floor(telemetry.uptimeSeconds / 60)}m ${Math.floor(telemetry.uptimeSeconds % 60)}s`
                        : 'Active'}
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Faculty</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.teacherCount ?? '—'} ({telemetry?.pendingApprovals ?? 0} pending)
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Live SSE Clients</span>
                    <span className="font-bold text-blue-600 dark:text-blue-400 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.sseClients ?? '—'}
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Classes</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.classCount ?? '—'}
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Subjects</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.subjectCount ?? '—'}
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Scheduled Arms</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.timetableClasses ?? '—'}
                    </span>
                  </div>
                  <div className="studio-bento p-3.5 rounded-2xl">
                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Requests / OTPs</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm mt-0.5 block font-mono-num">
                      {telemetry?.requestCount ?? 0} req · {telemetry?.pendingVerifications ?? 0} otp
                    </span>
                  </div>
                </div>

                {/* Store Key Inspector */}
                <div className="studio-bento p-5 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                        <FileJson size={15} className="text-blue-600 dark:text-blue-400" />
                        <span>Live Firestore Store Key Inspector</span>
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                        Project: {telemetry?.projectId || 'ota-smart-timetable'} · Version: {telemetry?.storeVersion || '—'}
                      </p>
                    </div>
                    <button
                      onClick={loadStoreKeys}
                      className="studio-btn-ghost px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1"
                    >
                      <RefreshCw size={12} />
                      <span>Reload Keys</span>
                    </button>
                  </div>

                  {storeKeys.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-5 space-y-1 max-h-[220px] overflow-y-auto custom-scrollbar pr-1">
                        {storeKeys.map(k => (
                          <button
                            key={k.key}
                            onClick={() => setSelectedStoreKey(k.key)}
                            className={`w-full text-left px-2.5 py-2 rounded-xl border text-xs transition ${
                              activeStoreKeyObj?.key === k.key
                                ? 'bg-blue-50/90 dark:bg-blue-950/50 border-blue-300/80 dark:border-blue-700 text-blue-900 dark:text-blue-200 font-bold'
                                : 'studio-inset text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800'
                            }`}
                          >
                            <div className="truncate font-mono text-[11px]">{k.key}</div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-normal font-mono-num">
                              {k.count} item(s) · {(k.bytes / 1024).toFixed(1)} KB
                            </div>
                          </button>
                        ))}
                      </div>
                      <div className="sm:col-span-7 bg-[#020617] text-slate-200 rounded-2xl p-3 flex flex-col max-h-[220px] border border-slate-800">
                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 text-[11px]">
                          <span className="font-mono text-blue-300 truncate">{activeStoreKeyObj?.key}</span>
                          {activeStoreKeyObj && (
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(activeStoreKeyObj.preview);
                                setCopiedStoreKey(activeStoreKeyObj.key);
                                setTimeout(() => setCopiedStoreKey(null), 2000);
                              }}
                              className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg flex items-center gap-1 text-[10px]"
                            >
                              {copiedStoreKey === activeStoreKeyObj.key ? <Check size={11} /> : <Copy size={11} />}
                              <span>{copiedStoreKey === activeStoreKeyObj.key ? 'Copied' : 'Copy'}</span>
                            </button>
                          )}
                        </div>
                        <pre className="text-[11px] font-mono overflow-auto custom-scrollbar whitespace-pre-wrap break-all flex-1 text-slate-300">
                          {activeStoreKeyObj?.preview || 'Select a key to preview'}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800/70 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate font-mono-num">Firestore DB: ai-studio-otasmarttimetabl-5b72f609</span>
              <button
                onClick={onClose}
                className="studio-btn-ghost px-3.5 py-1.5 font-semibold rounded-xl whitespace-nowrap shrink-0"
              >
                Close Console
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
