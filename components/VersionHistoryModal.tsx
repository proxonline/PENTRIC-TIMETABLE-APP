import React, { useEffect, useState } from 'react';
import {
  X,
  History,
  GitCompare,
  CheckCircle2,
  ShieldCheck,
  Wrench,
  Sparkles,
  AlertTriangle,
  Database,
  Loader2,
  Zap,
  Info,
} from 'lucide-react';
import { ReleaseRecord } from '../types';
import { storage } from '../services/storage';
import {
  CURRENT_APP_VERSION,
  CURRENT_BUILD_NUMBER,
  CURRENT_VERSION_NAME,
  ReleaseComparisonResult,
  compareReleases,
  formatReleaseDate,
} from '../services/versioning';

interface VersionHistoryModalProps {
  onClose: () => void;
  initialTab?: 'TIMELINE' | 'COMPARE';
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({
  onClose,
  initialTab = 'TIMELINE',
}) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [releases, setReleases] = useState<ReleaseRecord[]>([]);
  const [metaInfo, setMetaInfo] = useState({
    currentVersion: CURRENT_APP_VERSION,
    currentVersionName: CURRENT_VERSION_NAME,
    buildNumber: CURRENT_BUILD_NUMBER,
    schemaVersion: 2,
    migrationVersion: 2,
  });
  const [viewMode, setViewMode] = useState<'TIMELINE' | 'COMPARE'>(initialTab);
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await storage.fetchReleaseHistory();
        if (!active) return;
        const list: ReleaseRecord[] = Array.isArray(res.releases) ? res.releases : [];
        setReleases(list);
        setMetaInfo({
          currentVersion: res.currentVersion || CURRENT_APP_VERSION,
          currentVersionName: res.currentVersionName || CURRENT_VERSION_NAME,
          buildNumber: res.buildNumber || CURRENT_BUILD_NUMBER,
          schemaVersion: res.schemaVersion || 2,
          migrationVersion: res.migrationVersion || 2,
        });
        if (list.length >= 2) {
          setToId(list[0].id);
          setFromId(list[list.length - 1].id);
        } else if (list.length === 1) {
          setToId(list[0].id);
          setFromId(list[0].id);
        }
      } catch (err: any) {
        if (active) setError(err?.message || 'Could not load version history.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const fromRelease = releases.find((r) => r.id === fromId) || releases[releases.length - 1];
  const toRelease = releases.find((r) => r.id === toId) || releases[0];
  const comparison: ReleaseComparisonResult | null =
    fromRelease && toRelease ? compareReleases(fromRelease, toRelease, releases) : null;

  return (
    <div
      className="fixed inset-0 z-[99999] flex items-center justify-center p-3 sm:p-4 md:p-6 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="version-history-title"
    >
      <div className="studio-popover w-full max-w-4xl rounded-2xl sm:rounded-3xl overflow-hidden flex flex-col max-h-[92dvh] relative">
        {/* Atmospheric Header */}
        <div className="p-5 sm:p-7 bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white relative shrink-0 border-b border-white/10">
          <div className="pointer-events-none absolute -top-24 -right-12 w-64 h-64 rounded-full bg-blue-500/15 blur-3xl" />
          <button
            onClick={onClose}
            aria-label="Close Version History"
            className="absolute top-4 right-4 sm:top-5 sm:right-5 p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl transition cursor-pointer border border-white/10"
          >
            <X size={18} />
          </button>

          <div className="relative z-10 pr-12 space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-blue-300 flex items-center gap-2">
              <History size={13} />
              <span>Pentric Release Ledger · Honest Verifiable History</span>
            </div>
            <h2 id="version-history-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight font-display">
              Version History &amp; Release Comparisons
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 font-mono-num">
              <span>
                Installed: <strong className="text-white">{metaInfo.currentVersionName} {metaInfo.currentVersion}</strong>
              </span>
              <span className="text-white/30">·</span>
              <span>Build #{metaInfo.buildNumber}</span>
              <span className="text-white/30">·</span>
              <span>Schema v{metaInfo.schemaVersion}</span>
              <span className="text-white/30">·</span>
              <span>Migrations v{metaInfo.migrationVersion}</span>
            </div>

            {/* Mode Switcher */}
            <div className="pt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setViewMode('TIMELINE')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'TIMELINE'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'bg-white/10 text-slate-200 hover:bg-white/20'
                }`}
              >
                <History size={13} />
                <span>All Releases ({releases.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('COMPARE')}
                disabled={releases.length < 2}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                  viewMode === 'COMPARE'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'bg-white/10 text-slate-200 hover:bg-white/20'
                }`}
              >
                <GitCompare size={13} />
                <span>Compare Releases</span>
              </button>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-6 md:p-7 overflow-y-auto custom-scrollbar space-y-5 text-slate-700 dark:text-slate-200 flex-1">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400">
              <Loader2 size={24} className="animate-spin text-blue-600 dark:text-blue-400" />
              <span className="text-xs font-semibold">Loading verified release ledger...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          ) : viewMode === 'TIMELINE' ? (
            <div className="space-y-4">
              {releases.map((rel) => (
                <div
                  key={rel.id}
                  className="studio-inset p-4 sm:p-5 rounded-2xl space-y-3.5 border border-slate-200/80 dark:border-slate-700/70"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-slate-700/60">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                          {rel.versionName} <span className="text-blue-600 dark:text-blue-400">{rel.version}</span>
                        </h3>
                        {rel.version === metaInfo.currentVersion && (
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                            Current
                          </span>
                        )}
                        {rel.isHistoricalIncomplete && (
                          <span className="px-2 py-0.5 rounded-lg bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                            Incomplete Historical Baseline
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5">
                        <span>ID: {rel.id}</span>
                        <span>·</span>
                        <span>Build #{rel.buildNumber}</span>
                        <span>·</span>
                        <span>{rel.channel}</span>
                        <span>·</span>
                        <span>Date: {formatReleaseDate(rel)}</span>
                      </div>
                    </div>
                    <div className="text-[11px] font-mono-num text-slate-500 dark:text-slate-400 sm:text-right">
                      <div>Schema v{rel.compatibility?.targetSchemaVersion ?? 1}</div>
                      <div>Migrations: {(rel.migrationIds || []).length > 0 ? rel.migrationIds.join(', ') : 'None'}</div>
                    </div>
                  </div>

                  {rel.isHistoricalIncomplete && (
                    <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                      <Info size={14} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                      <span>
                        Historical information prior to release tracking is incomplete and no unverified dates or changelogs are fabricated.
                      </span>
                    </div>
                  )}

                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {rel.description}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {rel.newFeatures?.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <Sparkles size={13} className="text-blue-600 dark:text-blue-400" />
                          <span>New Features</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.newFeatures.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {rel.improvements?.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <CheckCircle2 size={13} className="text-indigo-600 dark:text-indigo-400" />
                          <span>Improvements</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.improvements.map((imp, i) => (
                            <li key={i}>{imp}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {rel.bugFixes?.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <Wrench size={13} className="text-amber-600 dark:text-amber-400" />
                          <span>Fixes</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.bugFixes.map((fix, i) => (
                            <li key={i}>{fix}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {rel.securityUpdates?.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <ShieldCheck size={13} className="text-emerald-600 dark:text-emerald-400" />
                          <span>Security Updates</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.securityUpdates.map((sec, i) => (
                            <li key={i}>{sec}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {rel.performanceImprovements && rel.performanceImprovements.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <Zap size={13} className="text-purple-600 dark:text-purple-400" />
                          <span>Performance</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.performanceImprovements.map((p, i) => (
                            <li key={i}>{p}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {rel.knownIssues && rel.knownIssues.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                          <AlertTriangle size={13} className="text-amber-500" />
                          <span>Notes &amp; Known Limitations</span>
                        </div>
                        <ul className="space-y-1 text-slate-600 dark:text-slate-300 list-disc pl-4">
                          {rel.knownIssues.map((k, i) => (
                            <li key={i}>{k}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* COMPARE VIEW */
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 studio-inset p-4 rounded-2xl">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1.5">
                    Baseline / From Release
                  </label>
                  <select
                    value={fromId}
                    onChange={(e) => setFromId(e.target.value)}
                    className="studio-input w-full px-3 py-2.5 rounded-xl text-xs font-bold outline-none"
                  >
                    {releases.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.versionName} {r.version} ({r.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1.5">
                    Target / To Release
                  </label>
                  <select
                    value={toId}
                    onChange={(e) => setToId(e.target.value)}
                    className="studio-input w-full px-3 py-2.5 rounded-xl text-xs font-bold outline-none"
                  >
                    {releases.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.versionName} {r.version} ({r.id})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {comparison && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="studio-inset p-3.5 rounded-2xl">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Direction</div>
                      <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                        {comparison.versionDirection}
                      </div>
                    </div>
                    <div className="studio-inset p-3.5 rounded-2xl">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Build Delta</div>
                      <div className="text-sm font-extrabold font-mono-num text-blue-600 dark:text-blue-400 mt-0.5">
                        {comparison.buildDelta >= 0 ? `+${comparison.buildDelta}` : comparison.buildDelta}
                      </div>
                    </div>
                    <div className="studio-inset p-3.5 rounded-2xl">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Schema Delta</div>
                      <div className="text-sm font-extrabold font-mono-num text-indigo-600 dark:text-indigo-400 mt-0.5">
                        {comparison.schemaVersionDelta >= 0
                          ? `+${comparison.schemaVersionDelta}`
                          : comparison.schemaVersionDelta}
                      </div>
                    </div>
                    <div className="studio-inset p-3.5 rounded-2xl">
                      <div className="text-[10px] font-bold uppercase text-slate-400">Compatibility</div>
                      <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {comparison.backwardCompatible ? 'Backward Compatible' : 'Migration Required'}
                      </div>
                    </div>
                  </div>

                  <div className="studio-inset p-4 rounded-2xl space-y-2 text-xs">
                    <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Database size={14} className="text-emerald-600 dark:text-emerald-400" />
                      <span>Required Sequential Migrations &amp; Data Protection</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      Migrations:{' '}
                      <span className="font-mono font-bold">
                        {comparison.requiredMigrations.length > 0
                          ? comparison.requiredMigrations.join(', ')
                          : 'None'}
                      </span>
                    </p>
                    {comparison.dataImpactNotes.map((note, idx) => (
                      <p key={idx} className="text-emerald-700 dark:text-emerald-300">
                        • {note}
                      </p>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {comparison.combinedNewFeatures.length > 0 && (
                      <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                        <div className="font-bold text-slate-900 dark:text-white">New Features Added</div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {comparison.combinedNewFeatures.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {comparison.combinedImprovements.length > 0 && (
                      <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                        <div className="font-bold text-slate-900 dark:text-white">Improvements</div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {comparison.combinedImprovements.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {comparison.combinedBugFixes.length > 0 && (
                      <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                        <div className="font-bold text-slate-900 dark:text-white">Bug Fixes</div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {comparison.combinedBugFixes.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {comparison.combinedSecurityUpdates.length > 0 && (
                      <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                        <div className="font-bold text-slate-900 dark:text-white">Security Updates</div>
                        <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                          {comparison.combinedSecurityUpdates.map((x, i) => (
                            <li key={i}>{x}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/90 dark:bg-slate-900/90 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Pentric Version Registry · Permanent Data Preservation Active
          </span>
          <button
            type="button"
            onClick={onClose}
            className="studio-btn-primary px-5 py-2 rounded-xl text-xs font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
