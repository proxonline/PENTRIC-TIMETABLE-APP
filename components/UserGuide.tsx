import React, { useState } from 'react';
import { 
  Shield, Users, BookOpen, AlertTriangle, 
  Sparkles, FileText
} from 'lucide-react';

interface Props {
  role: 'ADMIN' | 'TEACHER';
}

export const UserGuide: React.FC<Props> = ({ role }) => {
  const [activeTab, setActiveTab] = useState<'ADMIN' | 'TEACHER'>(role);

  return (
    <div className="max-w-5xl mx-auto space-y-8 pb-20 animate-in fade-in duration-300">
      
      {/* Header Banner */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white p-5 sm:p-7 md:p-10 rounded-2xl sm:rounded-3xl border border-white/10 shadow-xl">
        <div className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-blue-500/15 blur-3xl" />
        <div className="space-y-4 relative z-10 min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-300/90">
            Pentric Operational Reference · Built-in Manual
          </div>
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight font-display">
            User Guide & Documentation
          </h1>
          <p className="text-slate-300 text-sm md:text-base max-w-2xl leading-relaxed">
            Practical operational reference for school administrators and teaching staff to manage schedules, prevent clashes, and coordinate academic workflows.
          </p>
          
          {/* Tab Selector */}
          <div className="inline-flex flex-wrap gap-1 p-1 bg-white/10 backdrop-blur-md rounded-2xl border border-white/10 max-w-full">
            <button
              onClick={() => setActiveTab('ADMIN')}
              className={`px-3.5 sm:px-4 py-2 rounded-xl font-semibold text-xs transition cursor-pointer flex items-center gap-2 ${
                activeTab === 'ADMIN'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Shield size={14} /> Administrator Guide
            </button>
            <button
              onClick={() => setActiveTab('TEACHER')}
              className={`px-3.5 sm:px-4 py-2 rounded-xl font-semibold text-xs transition cursor-pointer flex items-center gap-2 ${
                activeTab === 'TEACHER'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Users size={14} /> Teacher Guide
            </button>
          </div>
        </div>
      </div>

      {/* --- ADMINISTRATOR GUIDE --- */}
      {activeTab === 'ADMIN' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          
          {/* Section 1 */}
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">01</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Administrative Dashboard & Overview</h2>
            </div>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              Administrators sign in using their administrator username and password. Upon logging in, the Dashboard summarizes live metrics for your institution:
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
              <div className="studio-inset p-4 rounded-2xl">
                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 mb-1">Faculty Statistics</div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">Review verified teachers, pending verification queues, and online active faculty counts.</p>
              </div>
              <div className="studio-inset p-4 rounded-2xl">
                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 mb-1">Curriculum & Classes</div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">Manage Junior and Senior class streams alongside weekly period budgets across cohorts.</p>
              </div>
              <div className="studio-inset p-4 rounded-2xl">
                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 mb-1">Schedule Status</div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">Track whether the master schedule is published to staff or staged in draft review mode.</p>
              </div>
            </div>
          </div>

          {/* Section 2 */}
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">02</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">School Structure & Curriculum Setup</h2>
            </div>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              The <strong>School Management</strong> area organizes OTA Total Academy configuration across three core directories:
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-sm text-slate-600 dark:text-slate-300">
              <div className="studio-inset p-4 rounded-2xl flex items-start gap-3">
                <BookOpen size={17} className="text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <div>
                  <strong className="text-slate-900 dark:text-slate-100 block mb-0.5">Classes</strong>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Manage Junior (JSS) and Senior (Science / Commercial BC) cohorts cleanly.</span>
                </div>
              </div>
              <div className="studio-inset p-4 rounded-2xl flex items-start gap-3">
                <FileText size={17} className="text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <div>
                  <strong className="text-slate-900 dark:text-slate-100 block mb-0.5">Curriculum</strong>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Configure weekly lesson frequencies, daily caps, and core/elective status.</span>
                </div>
              </div>
              <div className="studio-inset p-4 rounded-2xl flex items-start gap-3">
                <Users size={17} className="text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
                <div>
                  <strong className="text-slate-900 dark:text-slate-100 block mb-0.5">Faculty Directory</strong>
                  <span className="text-xs text-slate-500 dark:text-slate-400">Approve registered teachers and map subject and class allocations.</span>
                </div>
              </div>
            </div>
          </div>

          {/* Section 3 */}
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">03</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Timetable Generation & Clash Prevention</h2>
            </div>
            <p className="text-slate-600 dark:text-slate-300 text-sm leading-relaxed">
              Pentric schedules lessons across Monday–Friday (P1 to P8, with scheduled breaks and Friday P7–P8 reserved for Worship) using strict constraint verification.
            </p>
            <div className="p-4 bg-blue-50/70 dark:bg-blue-500/10 rounded-2xl border border-blue-200/70 dark:border-blue-400/20 space-y-1.5">
              <div className="font-semibold text-sm text-blue-900 dark:text-blue-200 flex items-center gap-2">
                <Sparkles size={15} className="text-blue-600 dark:text-blue-400" /> Zero Double-Booking Guarantees
              </div>
              <p className="text-xs text-blue-800/90 dark:text-blue-200/80 leading-relaxed">
                Teachers cannot be assigned to two classes during the same period (Inter-Clash), and classrooms cannot host conflicting subjects (Room-Clash). Manual Studio mode validates every placement live before committing.
              </p>
            </div>
          </div>

          {/* Section 4 */}
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">04</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Manual Studio & Exports</h2>
            </div>
            <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc list-inside">
              <li>Switch to <strong>Manual Builder</strong> inside Master Schedule to hand-place subjects with real-time clash warnings.</li>
              <li>Click any slot in the grid to adjust subject, instructor, or venue with automatic inter-clash checks.</li>
              <li>Export schedules cleanly to Master PDF Booklets, Excel workbooks, CSV spreadsheets, or high-resolution PNG snapshots.</li>
            </ul>
          </div>

          {/* Section 5 */}
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-4 border-rose-200/70 dark:border-rose-500/20">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold font-mono-num text-sm">05</div>
              <h2 className="text-lg md:text-xl font-bold text-rose-900 dark:text-rose-200 font-display">Security & Operational Safeguards</h2>
            </div>
            <div className="p-4 bg-rose-50/70 dark:bg-rose-500/10 rounded-2xl border border-rose-200/70 dark:border-rose-400/20 text-xs text-rose-800 dark:text-rose-200 space-y-2">
              <div className="font-semibold flex items-center gap-1.5 text-rose-900 dark:text-rose-100">
                <AlertTriangle size={15} /> Protected Operations
              </div>
              <ul className="list-disc list-inside space-y-1 opacity-90">
                <li>Sensitive administrative operations and credential recovery require Super Admin authorization.</li>
                <li>Published timetables use revision checks to prevent accidental overwrites during concurrent edits.</li>
              </ul>
            </div>
          </div>

        </div>
      )}

      {/* --- TEACHER GUIDE --- */}
      {activeTab === 'TEACHER' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          
          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-3">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">01</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Account Registration & Email OTP Verification</h2>
            </div>
            <ul className="list-disc list-inside space-y-2 text-sm text-slate-600 dark:text-slate-300">
              <li>Complete Full Name, Email Address, Username, and Password in the Faculty Sign Up tab.</li>
              <li>Confirm the 6-digit verification code dispatched to your inbox.</li>
              <li>Administration verifies and activates your account prior to dashboard access.</li>
            </ul>
          </div>

          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-3">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">02</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Faculty Profile & Workspace Themes</h2>
            </div>
            <ul className="list-disc list-inside space-y-2 text-sm text-slate-600 dark:text-slate-300">
              <li>Open the <strong>Profile</strong> tab to update contact details, bio, and profile photo.</li>
              <li>Switch between seven light and dark faculty themes from the dashboard theme selector.</li>
            </ul>
          </div>

          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-3">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">03</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Availability & Personal Timetable</h2>
            </div>
            <ul className="list-disc list-inside space-y-2 text-sm text-slate-600 dark:text-slate-300">
              <li>Mark preferred and unavailable slots in the weekly availability grid for automated solver consideration.</li>
              <li>Tap any slot in <strong>My Timetable</strong> to attach lesson notes or study links for that period.</li>
            </ul>
          </div>

          <div className="studio-bento p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl space-y-3">
            <div className="flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold font-mono-num text-sm">04</div>
              <h2 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white font-display">Period Swaps & Staff Collaboration</h2>
            </div>
            <ul className="list-disc list-inside space-y-2 text-sm text-slate-600 dark:text-slate-300">
              <li>Browse class timetables under <strong>School Timetable</strong> and tap any colleague’s lesson to propose a friendly swap.</li>
              <li>Track approvals, time-off requests, and institutional alerts directly inside <strong>Messages</strong>.</li>
            </ul>
          </div>

        </div>
      )}

      {/* Footer Branding Note */}
      <div className="text-center pt-6 border-t border-slate-200/70 dark:border-white/10 text-xs text-slate-500 dark:text-slate-400">
        Pentric Timetable Management System · Created by{' '}
        <a href="https://pbfa.netlify.app" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2 hover:text-blue-600 dark:hover:text-blue-400">
          PBFA INNOVATIONS AND TECHNOLOGY
        </a>{' '}
        (pbfa.netlify.app)
      </div>

    </div>
  );
};
