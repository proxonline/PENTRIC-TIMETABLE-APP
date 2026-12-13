import React, { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  Database,
  RefreshCw,
  History,
  Sparkles,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { storage } from '../services/storage';
import { IntegrityIssue } from '../types';

interface AdminHealthSummary {
  status: 'HEALTHY' | 'ATTENTION' | 'CRITICAL';
  checkedAt: number;
  appVersion: string;
  versionName: string;
  buildNumber: number;
  schemaVersion: number;
  migrationVersion: number;
  lastMigratedAt: number | null;
  lastBackupAt: number | null;
  lastBackupVerified: boolean;
  verifiedBackupCount: number;
  recordCounts: Record<string, number>;
  timetableIntegrity: {
    hasPublished: boolean;
    revisionId: number;
    hasDraft: boolean;
    historyCount: number;
    scheduledSlots: number;
    clashCount: number;
  };
  issues: IntegrityIssue[];
}

interface SystemHealthPanelProps {
  onOpenVersionHistory: () => void;
  onOpenWhatsNew: () => void;
}

export const SystemHealthPanel: React.FC<SystemHealthPanelProps> = ({
  onOpenVersionHistory,
  onOpenWhatsNew,
}) => {
  const [health, setHealth] = useState<AdminHealthSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await storage.fetchAdminSystemHealth();
      if (res?.health) {
        setHealth(res.health);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to inspect system health.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHealth();
  }, [loadHealth]);

  const statusBadge =
    health?.status === 'HEALTHY'
      ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
      : health?.status === 'CRITICAL'
        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/70'
        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70';

  return (
    <section className="md:col-span-2 bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-8 shadow-sm border border-slate-200 dark:border-slate-800 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Database size={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">
                System Version &amp; Data Protection
              </h2>
              {health && (
                <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold uppercase tracking-wider ${statusBadge}`}>
                  {health.status}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Read-only database integrity summary, schema tracking, and verified backup status
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenWhatsNew}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <Sparkles size={14} className="text-blue-600 dark:text-blue-400" />
            <span>What&apos;s New</span>
          </button>
          <button
            type="button"
            onClick={onOpenVersionHistory}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
          >
            <History size={14} className="text-indigo-600 dark:text-indigo-400" />
            <span>Version History</span>
          </button>
          <button
            type="button"
            onClick={loadHealth}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span>Run Check</span>
          </button>
        </div>
      </div>

      {loading && !health ? (
        <div className="py-8 flex items-center justify-center gap-2 text-slate-500 text-xs font-semibold">
          <Loader2 size={16} className="animate-spin text-blue-600" />
          <span>Inspecting schema state and database integrity...</span>
        </div>
      ) : error ? (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-semibold">
          {error}
        </div>
      ) : health ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Application</div>
              <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-1">
                {health.versionName} {health.appVersion}
              </div>
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                Build #{health.buildNumber}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Schema &amp; Migrations</div>
              <div className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
                Schema v{health.schemaVersion} · M{health.migrationVersion}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {health.lastMigratedAt ? `Migrated ${new Date(health.lastMigratedAt).toLocaleDateString()}` : 'Baseline synchronized'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Verified Backups</div>
              <div className="text-sm font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
                {health.verifiedBackupCount} Checkpoint{health.verifiedBackupCount === 1 ? '' : 's'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {health.lastBackupAt
                  ? `Last: ${new Date(health.lastBackupAt).toLocaleDateString()}`
                  : 'Auto-created before updates'}
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Timetable Status</div>
              <div className="text-sm font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
                {health.timetableIntegrity.hasPublished
                  ? `Rev #${health.timetableIntegrity.revisionId}`
                  : 'Draft #0'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {health.timetableIntegrity.scheduledSlots} slots · {health.timetableIntegrity.clashCount} clashes
              </div>
            </div>
          </div>

          {/* Protected Records Snapshot */}
          <div className="p-4 rounded-xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-700/60">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2.5">
              Protected Institutional Collections
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Faculty:</span>{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {health.recordCounts['ota_teachers_v3'] ?? 0}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Classes:</span>{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {health.recordCounts['ota_classes'] ?? 0}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Subjects:</span>{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {health.recordCounts['ota_subjects_v2'] ?? 0}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">History Snapshots:</span>{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {health.recordCounts['ota_history_v2'] ?? 0}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Schools:</span>{' '}
                <strong className="font-mono-num text-slate-900 dark:text-white">
                  {health.recordCounts['ota_schools_v1'] ?? 0}
                </strong>
              </div>
            </div>
          </div>

          {/* Advisory Issues or All-Clear */}
          {health.issues.length === 0 ? (
            <div className="p-4 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60 flex items-center gap-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 size={16} className="shrink-0" />
              <span>All checked collections, schema metadata, and timetable references passed integrity inspection.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {health.issues.map((issue) => (
                <div
                  key={issue.id}
                  className="p-3.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 text-xs flex items-start gap-2.5"
                >
                  {issue.severity === 'LOW' ? (
                    <ShieldCheck size={15} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle size={15} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      [{issue.severity}] {issue.message}
                    </div>
                    <div className="text-slate-600 dark:text-slate-300 mt-0.5">{issue.recommendedAction}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
};
