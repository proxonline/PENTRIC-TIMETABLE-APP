import React, { useState } from 'react';
import { X, CheckCircle2, Shield, Calendar, Users, Layers, History, Sparkles } from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  CURRENT_BUILD_NUMBER,
  CURRENT_VERSION_NAME,
  SENTINEL_RELEASE,
} from '../services/versioning';
import { ReleaseRecord } from '../types';
import { storage } from '../services/storage';
import { VersionHistoryModal } from './VersionHistoryModal';
import { WhatsNewModal } from './WhatsNewModal';

interface Props {
  onClose: () => void;
  onOpenVersionHistory?: () => void;
  onOpenWhatsNew?: () => void;
}

export const AboutUsModal: React.FC<Props> = ({
  onClose,
  onOpenVersionHistory,
  onOpenWhatsNew,
}) => {
  const [internalShowHistory, setInternalShowHistory] = useState(false);
  const [internalWhatsNewRelease, setInternalWhatsNewRelease] = useState<ReleaseRecord | null>(null);

  const handleOpenHistory = () => {
    if (onOpenVersionHistory) {
      onClose();
      onOpenVersionHistory();
    } else {
      setInternalShowHistory(true);
    }
  };

  const handleOpenWhatsNew = async () => {
    if (onOpenWhatsNew) {
      onClose();
      onOpenWhatsNew();
      return;
    }
    try {
      const res = await storage.fetchReleaseHistory();
      const published = Array.isArray(res.releases)
        ? res.releases.find((r) => !r.isHistoricalIncomplete && r.status === 'PUBLISHED')
        : null;
      setInternalWhatsNewRelease(published || SENTINEL_RELEASE);
    } catch {
      setInternalWhatsNewRelease(SENTINEL_RELEASE);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-[99997] flex items-center justify-center p-3 sm:p-4 md:p-8 animate-in fade-in duration-200 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs">
        <div className="studio-popover w-full max-w-4xl rounded-2xl sm:rounded-3xl relative overflow-hidden flex flex-col max-h-[90dvh]">
          
          {/* Top Atmospheric Header */}
          <div className="p-5 sm:p-7 md:p-10 bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white relative shrink-0 border-b border-white/10">
            <div className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-blue-500/15 blur-3xl" />
            <button 
              onClick={onClose} 
              className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2 sm:p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl transition-colors cursor-pointer border border-white/10"
              title="Close modal"
            >
              <X size={18} />
            </button>

            <div className="space-y-3 relative z-10 pr-12 sm:pr-0">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-300/90">
                Pentric Institutional Suite · {CURRENT_VERSION_NAME} {CURRENT_APP_VERSION} (Build #{CURRENT_BUILD_NUMBER})
              </div>
              <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight font-display">
                About Pentric
              </h1>
              <p className="text-slate-300 text-sm md:text-base max-w-xl leading-relaxed">
                Engineered by{' '}
                <a href="https://pbfa.netlify.app" target="_blank" rel="noopener noreferrer" className="text-white font-semibold underline decoration-blue-400/60 underline-offset-4 hover:text-blue-200 transition-colors">
                  PBFA INNOVATIONS AND TECHNOLOGY
                </a>{' '}
                <span className="text-slate-400">(pbfa.netlify.app)</span>
              </p>
            </div>
          </div>

          {/* Scrollable Content Body */}
          <div className="p-5 sm:p-7 md:p-10 overflow-y-auto space-y-6 sm:space-y-7 text-slate-700 dark:text-slate-300 leading-relaxed text-sm custom-scrollbar">
            
            <div className="space-y-3">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white font-display">What is Pentric?</h2>
              <p className="text-slate-700 dark:text-slate-200">
                <strong className="font-semibold text-slate-900 dark:text-white">Pentric</strong> is a modern academic timetable and faculty operations platform built to manage school scheduling in a structured, conflict-free, and dependable way.
              </p>
              <p className="text-slate-600 dark:text-slate-400">
                From curriculum period budgeting and availability mapping to real-time manual studio editing and campus-wide governance, Pentric eliminates scheduling conflicts so educators can focus on teaching.
              </p>
            </div>

            <div className="studio-inset p-5 md:p-6 rounded-2xl space-y-2.5">
              <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-center gap-2">
                <CheckCircle2 size={17} className="text-blue-600 dark:text-blue-400" />
                <span>Engineering &amp; Permanent Data Preservation Commitment</span>
              </h3>
              <p className="text-xs md:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Every module has been tested across full-school curriculum constraints, concurrency publish checks, automatic pre-update backups, sequential database migrations, and live real-time device sync to protect institutional data across upgrades.
              </p>
              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleOpenWhatsNew}
                  className="px-3.5 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/70 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Sparkles size={14} />
                  <span>What&apos;s New ({CURRENT_VERSION_NAME} {CURRENT_APP_VERSION})</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenHistory}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer"
                >
                  <History size={14} />
                  <span>Version History &amp; Comparisons</span>
                </button>
              </div>
            </div>

            <div className="space-y-3.5">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white font-display">Core Capabilities</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                    <div className="w-7 h-7 rounded-lg bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                      <Calendar size={15} />
                    </div>
                    <span>Constraint Scheduling</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Strict clash prevention guaranteeing zero teacher or venue double-bookings across Monday–Friday schedules.
                  </p>
                </div>

                <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                    <div className="w-7 h-7 rounded-lg bg-indigo-600/10 dark:bg-indigo-400/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <Users size={15} />
                    </div>
                    <span>Faculty Management</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Verified educator onboarding, workload balancing, peer swap workflows, and personalized schedule views.
                  </p>
                </div>

                <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                    <div className="w-7 h-7 rounded-lg bg-emerald-600/10 dark:bg-emerald-400/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                      <Layers size={15} />
                    </div>
                    <span>OTA Academy Portal</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Dedicated institutional workspace tailored for OTA Total Academy workflows, term settings, and security controls.
                  </p>
                </div>

                <div className="studio-inset p-4 rounded-2xl space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-sm text-slate-900 dark:text-white">
                    <div className="w-7 h-7 rounded-lg bg-amber-600/10 dark:bg-amber-400/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                      <Shield size={15} />
                    </div>
                    <span>Real-Time Cloud Sync</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Real-time Cloud Firestore and SSE synchronization across all connected campus devices.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-5 border-t border-slate-200/80 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div>
                <strong className="font-semibold text-slate-700 dark:text-slate-200">
                  Pentric {CURRENT_VERSION_NAME} {CURRENT_APP_VERSION}
                </strong>{' '}
                · Built by{' '}
                <a href="https://pbfa.netlify.app" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400">
                  PBFA INNOVATIONS AND TECHNOLOGY
                </a>
              </div>
              <button
                onClick={onClose}
                className="studio-btn-primary px-5 py-2.5 font-semibold rounded-xl text-xs cursor-pointer"
              >
                Close Overview
              </button>
            </div>

          </div>
        </div>
      </div>

      {internalShowHistory && (
        <VersionHistoryModal onClose={() => setInternalShowHistory(false)} />
      )}

      {internalWhatsNewRelease && (
        <WhatsNewModal
          release={internalWhatsNewRelease}
          readOnlyPreview
          onDismiss={() => setInternalWhatsNewRelease(null)}
          onExploreHistory={() => {
            setInternalWhatsNewRelease(null);
            setInternalShowHistory(true);
          }}
        />
      )}
    </>
  );
};

