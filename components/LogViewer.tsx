import React, { useMemo } from 'react';
import { LogEntry } from '../types';
import { AlertTriangle, CheckCircle, Info, XCircle, Wrench } from 'lucide-react';

interface Props {
  logs: LogEntry[];
  onClose?: () => void;
}

export const LogViewer: React.FC<Props> = ({ logs, onClose }) => {
  
  const analyzedLogs = useMemo(() => {
    return logs.map(log => {
      let fix = '';
      if (log.type === 'error' || log.type === 'warning') {
        if (log.message.includes('unscheduled periods')) {
          fix = 'Total subject periods exceed available slots. Reduce subject frequencies in "Curriculum" or add more periods.';
        } else if (log.message.includes('Missing Arabic')) {
          fix = 'Ensure "Arabic" is added to the class subjects and has a teacher assigned.';
        } else if (log.message.includes('Solver finished but failed')) {
          fix = 'The constraints are too tight. Try adding more teachers, reducing subject loads, or allowing more double periods.';
        } else if (log.message.includes('Validation failed')) {
          fix = 'The generated timetable did not meet strict requirements. Check subject frequencies and teacher availability.';
        }
      }
      return { ...log, fix };
    });
  }, [logs]);

  const errorCount = logs.filter(l => l.type === 'error').length;
  const warningCount = logs.filter(l => l.type === 'warning').length;

  return (
    <div className="studio-bento rounded-2xl overflow-hidden flex flex-col max-h-[80vh]">
      <div className="p-5 sm:p-6 border-b border-slate-200/70 dark:border-white/[0.08] flex justify-between items-center bg-slate-50/60 dark:bg-white/[0.02]">
        <div>
          <h3 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white font-display">Generation Report</h3>
          <div className="flex gap-2.5 mt-1 text-xs font-semibold font-mono-num">
            <span className={errorCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}>{errorCount} Errors</span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span className={warningCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}>{warningCount} Warnings</span>
          </div>
        </div>
        {onClose && (
          <button onClick={onClose} className="p-2 hover:bg-slate-200/70 dark:hover:bg-white/10 rounded-xl transition-colors cursor-pointer">
            <XCircle size={20} className="text-slate-400"/>
          </button>
        )}
      </div>

      <div className="overflow-y-auto p-5 sm:p-6 space-y-3 custom-scrollbar flex-1">
        {analyzedLogs.length === 0 ? (
          <div className="text-center py-12 text-xs text-slate-400">No solver execution logs recorded.</div>
        ) : (
          analyzedLogs.map((log, idx) => (
            <div key={idx} className={`p-4 rounded-2xl border flex gap-3.5 ${
              log.type === 'error' ? 'bg-rose-50/80 dark:bg-rose-500/10 border-rose-200/70 dark:border-rose-400/20' :
              log.type === 'warning' ? 'bg-amber-50/80 dark:bg-amber-500/10 border-amber-200/70 dark:border-amber-400/20' :
              log.type === 'success' ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200/70 dark:border-emerald-400/20' :
              'studio-inset'
            }`}>
              <div className={`mt-0.5 shrink-0 ${
                log.type === 'error' ? 'text-rose-600 dark:text-rose-400' :
                log.type === 'warning' ? 'text-amber-600 dark:text-amber-400' :
                log.type === 'success' ? 'text-emerald-600 dark:text-emerald-400' :
                'text-blue-600 dark:text-blue-400'
              }`}>
                {log.type === 'error' ? <XCircle size={18}/> :
                 log.type === 'warning' ? <AlertTriangle size={18}/> :
                 log.type === 'success' ? <CheckCircle size={18}/> :
                 <Info size={18}/>}
              </div>
              
              <div className="flex-1 min-w-0">
                <div className={`font-semibold text-sm mb-1 ${
                  log.type === 'error' ? 'text-rose-900 dark:text-rose-200' :
                  log.type === 'warning' ? 'text-amber-900 dark:text-amber-200' :
                  log.type === 'success' ? 'text-emerald-900 dark:text-emerald-200' :
                  'text-slate-800 dark:text-slate-100'
                }`}>
                  {log.message}
                </div>
                <div className="text-[11px] text-slate-400 font-mono-num">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </div>

                {log.fix && (
                  <div className="mt-3 flex items-start gap-2 bg-white/75 dark:bg-slate-900/60 p-3 rounded-xl border border-slate-200/70 dark:border-white/10">
                    <Wrench size={14} className="mt-0.5 text-slate-500 dark:text-slate-400 shrink-0"/>
                    <div>
                      <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 uppercase tracking-wider block mb-0.5">Suggested Fix</span>
                      <span className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">{log.fix}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
