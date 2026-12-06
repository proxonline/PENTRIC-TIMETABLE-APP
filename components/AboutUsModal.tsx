import React from 'react';
import { X, CheckCircle2, Shield, Calendar, Users, Layers } from 'lucide-react';

interface Props {
  onClose: () => void;
}

export const AboutUsModal: React.FC<Props> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 md:p-8 animate-in fade-in duration-200 bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs">
      <div className="studio-popover w-full max-w-4xl rounded-3xl relative overflow-hidden flex flex-col max-h-[90vh]">
        
        {/* Top Atmospheric Header */}
        <div className="p-7 md:p-10 bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white relative shrink-0 border-b border-white/10">
          <div className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-blue-500/15 blur-3xl" />
          <button 
            onClick={onClose} 
            className="absolute top-6 right-6 p-2.5 bg-white/10 hover:bg-white/20 text-white rounded-xl transition-colors cursor-pointer border border-white/10"
            title="Close modal"
          >
            <X size={18} />
          </button>

          <div className="space-y-3 relative z-10">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-300/90">
              Pentric Institutional Suite · Production Overview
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
        <div className="p-7 md:p-10 overflow-y-auto space-y-7 text-slate-700 dark:text-slate-300 leading-relaxed text-sm custom-scrollbar">
          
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
              <span>Engineering & Quality Commitment</span>
            </h3>
            <p className="text-xs md:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Every module has been rigorously tested across full-school curriculum constraints, concurrency publish checks, and live real-time device sync to ensure rock-solid daily operation.
            </p>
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
              <strong className="font-semibold text-slate-700 dark:text-slate-200">Pentric Production Suite</strong> · Built by{' '}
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
  );
};
