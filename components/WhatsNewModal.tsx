import React, { useState } from 'react';
import {
  X,
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  Wrench,
  Zap,
  Lock,
  Info,
  ArrowRight,
  Database,
} from 'lucide-react';
import { ReleaseRecord } from '../types';
import { formatReleaseDate } from '../services/versioning';

interface WhatsNewModalProps {
  release: ReleaseRecord;
  onDismiss: (releaseId: string) => Promise<void> | void;
  onExploreHistory?: (releaseId: string) => Promise<void> | void;
  readOnlyPreview?: boolean;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({
  release,
  onDismiss,
  onExploreHistory,
  readOnlyPreview = false,
}) => {
  const [submitting, setSubmitting] = useState(false);

  const handleDismissClick = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onDismiss(release.id);
    } finally {
      setSubmitting(false);
    }
  };

  const handleExploreClick = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      if (onExploreHistory) {
        await onExploreHistory(release.id);
      } else {
        await onDismiss(release.id);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const renderSection = (
    title: string,
    items: string[] | undefined,
    Icon: React.ComponentType<{ size?: number; className?: string }>,
    accentClass: string
  ) => {
    if (!items || items.length === 0) return null;
    return (
      <div className="studio-inset p-4 rounded-2xl space-y-2.5">
        <div className="flex items-center gap-2 font-bold text-xs uppercase tracking-wider text-slate-800 dark:text-slate-100">
          <Icon size={15} className={accentClass} />
          <span>{title}</span>
        </div>
        <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2 leading-relaxed">
              <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-blue-500/80 shrink-0" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[99998] flex items-center justify-center p-3 sm:p-4 md:p-6 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whats-new-title"
    >
      <div className="studio-popover w-full max-w-3xl rounded-2xl sm:rounded-3xl overflow-hidden flex flex-col max-h-[92dvh] relative">
        {/* Atmospheric Header */}
        <div className="p-5 sm:p-7 bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white relative shrink-0 border-b border-white/10">
          <div className="pointer-events-none absolute -top-24 -right-12 w-64 h-64 rounded-full bg-blue-500/15 blur-3xl" />
          <button
            onClick={handleDismissClick}
            disabled={submitting}
            aria-label="Dismiss What's New"
            className="absolute top-4 right-4 sm:top-5 sm:right-5 p-2 bg-white/10 hover:bg-white/20 text-white rounded-xl transition cursor-pointer border border-white/10"
          >
            <X size={18} />
          </button>

          <div className="relative z-10 pr-12 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold uppercase tracking-[0.12em] text-blue-300">
              <Sparkles size={13} className="text-blue-300" />
              <span>What&apos;s New in Pentric</span>
              <span className="text-white/40">·</span>
              <span>{release.channel} Release</span>
            </div>
            <h2 id="whats-new-title" className="text-2xl sm:text-3xl font-extrabold tracking-tight font-display">
              {release.versionName} <span className="text-blue-300">{release.version}</span>
            </h2>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 font-mono-num">
              <span>Release Date: {formatReleaseDate(release)}</span>
              <span className="text-white/30">·</span>
              <span>Build #{release.buildNumber}</span>
              <span className="text-white/30">·</span>
              <span>ID: {release.id}</span>
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 sm:p-6 md:p-7 overflow-y-auto custom-scrollbar space-y-4 sm:space-y-5 text-slate-700 dark:text-slate-200">
          {/* Summary & Why Necessary */}
          <div className="space-y-3">
            <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed font-medium">
              {release.description}
            </p>
            {release.whyNecessary && (
              <div className="p-3.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/35 border border-blue-200/70 dark:border-blue-800/60 text-xs sm:text-sm text-slate-700 dark:text-slate-200 flex items-start gap-2.5">
                <Info size={16} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">Why this update was introduced: </span>
                  <span>{release.whyNecessary}</span>
                </div>
              </div>
            )}
          </div>

          {/* Data Protection & Action Status Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                <Database size={14} />
                <span>
                  {release.existingDataAffected ? 'Data Migration Applied' : 'Existing Data Protected'}
                </span>
              </div>
              <p className="text-xs text-emerald-900/80 dark:text-emerald-200/90 leading-relaxed">
                {release.dataImpactNote ||
                  'All saved teachers, timetables, drafts, and school configurations remain preserved.'}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-100/80 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-100">
                <CheckCircle2 size={14} className="text-blue-600 dark:text-blue-400" />
                <span>
                  {release.userActionRequired ? 'Action Required' : 'No User Action Required'}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {release.whatChangedSummary ||
                  'You can continue working normally — all updates are backward-compatible.'}
              </p>
            </div>
          </div>

          {/* Categorized Changes */}
          <div className="space-y-3">
            {renderSection('New Features', release.newFeatures, Sparkles, 'text-blue-600 dark:text-blue-400')}
            {renderSection('Improvements', release.improvements, CheckCircle2, 'text-indigo-600 dark:text-indigo-400')}
            {renderSection('Bug Fixes', release.bugFixes, Wrench, 'text-amber-600 dark:text-amber-400')}
            {renderSection('Security Updates', release.securityUpdates, ShieldCheck, 'text-emerald-600 dark:text-emerald-400')}
            {renderSection('Performance Improvements', release.performanceImprovements, Zap, 'text-purple-600 dark:text-purple-400')}
          </div>

          {/* What Remained Unchanged */}
          {release.whatRemainedUnchanged && release.whatRemainedUnchanged.length > 0 && (
            <div className="p-4 rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/70 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                <Lock size={14} className="text-emerald-600 dark:text-emerald-400" />
                <span>What Remained Unchanged</span>
              </div>
              <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300">
                {release.whatRemainedUnchanged.map((line, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <div className="text-[11px] text-slate-500 dark:text-slate-400 text-center sm:text-left">
            {readOnlyPreview
              ? 'Viewing release announcement details'
              : 'Dismissing marks this update as acknowledged for your account only.'}
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {onExploreHistory && (
              <button
                type="button"
                onClick={handleExploreClick}
                disabled={submitting}
                className="studio-btn-ghost px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Explore What&apos;s New &amp; History</span>
                <ArrowRight size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={handleDismissClick}
              disabled={submitting}
              className="studio-btn-primary px-5 py-2.5 rounded-xl text-xs font-bold cursor-pointer"
            >
              {readOnlyPreview ? 'Close' : 'Acknowledge & Dismiss'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
