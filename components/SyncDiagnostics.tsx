import React, { useState, useEffect } from 'react';
import { collection, onSnapshot, setDoc, doc } from 'firebase/firestore';
import { db } from '../services/firebase';
import { storage } from '../services/storage';
import { Send, Activity, RefreshCw, AlertTriangle, CheckCircle, Smartphone, Clock, ShieldAlert } from 'lucide-react';

interface PingDoc {
  id: string;
  deviceId: string;
  deviceLabel: string;
  timestamp: number;
}

let sessionDeviceId = '';
let sessionDeviceLabel = '';

export const SyncDiagnostics: React.FC = () => {
  const [deviceId, setDeviceId] = useState<string>('');
  const [deviceLabel, setDeviceLabel] = useState<string>('');
  const [pings, setPings] = useState<PingDoc[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendSuccess, setSendSuccess] = useState<boolean>(false);
  const [subError, setSubError] = useState<string | null>(null);
  const [recentErrors, setRecentErrors] = useState<any[]>([]);
  const [retryCount, setRetryCount] = useState<number>(0);

  useEffect(() => {
    if (!sessionDeviceId) {
      sessionDeviceId = 'dev_' + Math.random().toString(36).substring(2, 9);
    }
    if (!sessionDeviceLabel) {
      sessionDeviceLabel = `Device (${sessionDeviceId.slice(-4)})`;
    }
    setDeviceId(sessionDeviceId);
    setDeviceLabel(sessionDeviceLabel);

    // Initial load of recent errors from storage
    try {
      if ((storage as any).cloudSync) {
        setRecentErrors((storage as any).cloudSync.getRecentErrors() || []);
      }
    } catch {}

    // Live subscription to ota_sync_diagnostics Firestore collection
    let unsubscribe: () => void = () => {};

    try {
      const coll = collection(db, 'ota_sync_diagnostics');
      unsubscribe = onSnapshot(coll, (snapshot) => {
        setSubError(null);
        const docsList: PingDoc[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data) {
            docsList.push({
              id: docSnap.id,
              deviceId: data.deviceId || 'Unknown',
              deviceLabel: data.deviceLabel || 'Unnamed Device',
              timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now()
            });
          }
        });
        docsList.sort((a, b) => b.timestamp - a.timestamp);
        setPings(docsList);
      }, (err: any) => {
        const code = err?.code || '';
        const msg = err?.message || String(err);
        setSubError(`${code ? `[Code: ${code}] ` : ''}${msg}`);
        console.warn('Sync Diagnostics snapshot status:', code, msg);
      });
    } catch (e: any) {
      setSubError(`Failed to attach snapshot listener: ${e?.message || String(e)}`);
    }

    return () => {
      unsubscribe();
    };
  }, [retryCount]);

  const handleLabelChange = (val: string) => {
    sessionDeviceLabel = val;
    setDeviceLabel(val);
  };

  const handleSendPing = async () => {
    setIsSending(true);
    setSendError(null);
    setSendSuccess(false);

    const pingId = `ping_${deviceId}_${Date.now()}`;
    const pingData = {
      deviceId,
      deviceLabel: deviceLabel.trim() || `Device (${deviceId.slice(-4)})`,
      timestamp: Date.now()
    };

    try {
      await setDoc(doc(db, 'ota_sync_diagnostics', pingId), pingData);
      setSendSuccess(true);
      setTimeout(() => setSendSuccess(false), 3000);
    } catch (err: any) {
      const code = err?.code ? `[Firestore Code: ${err.code}] ` : '';
      const msg = err?.message || String(err);
      setSendError(`${code}${msg}`);
      console.error('Send Test Ping failed:', err);
    } finally {
      setIsSending(false);
      // Refresh error log
      try {
        if ((storage as any).cloudSync) {
          setRecentErrors((storage as any).cloudSync.getRecentErrors() || []);
        }
      } catch {}
    }
  };

  const formatAgo = (ts: number) => {
    const diffSec = Math.floor((Date.now() - ts) / 1000);
    if (diffSec < 5) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHrs = Math.floor(diffMin / 60);
    return `${diffHrs}h ago`;
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-br from-[#0b132b] via-[#132043] to-[#1a1c42] text-white rounded-3xl p-6 border border-white/10 shadow-lg flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/20 border border-blue-400/30 flex items-center justify-center text-blue-300">
              <Activity className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold font-display">Cross-Device Sync Diagnostics</h1>
          </div>
          <p className="text-slate-300 text-xs sm:text-sm mt-1.5">
            Verify live Firestore channel connectivity and inspect real-time synchronization latency across endpoints.
          </p>
        </div>
        <div className="bg-white/10 backdrop-blur-md border border-white/15 px-4 py-2.5 rounded-2xl text-right">
          <div className="text-[11px] text-slate-300 uppercase tracking-wider font-semibold">Current Device</div>
          <div className="text-xs font-mono-num font-bold text-white mt-0.5">{deviceId || 'Initializing...'}</div>
        </div>
      </div>

      {/* Ping Controls */}
      <div className="studio-bento rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 font-display">
            <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Dispatch Test Ping</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Writes an ephemeral heartbeat document to Firestore. Open this screen on another device to confirm live cross-device propagation.
          </p>
        </div>

        <div className="flex flex-col md:flex-row gap-3 items-end">
          <div className="flex-1 w-full">
            <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
              Device Label
            </label>
            <input
              type="text"
              value={deviceLabel}
              onChange={(e) => handleLabelChange(e.target.value)}
              placeholder="e.g. Front Office Workstation"
              className="studio-input w-full px-4 py-2.5 rounded-xl text-sm"
            />
          </div>
          <button
            onClick={handleSendPing}
            disabled={isSending}
            className="studio-btn-primary w-full md:w-auto px-5 py-2.5 font-semibold rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 text-xs cursor-pointer"
          >
            {isSending ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            <span>Send Test Ping</span>
          </button>
        </div>

        {/* Success Alert */}
        {sendSuccess && (
          <div className="bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-400/25 text-emerald-800 dark:text-emerald-200 rounded-2xl p-3.5 flex items-center gap-3 text-xs font-medium animate-in fade-in">
            <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Ping written to Firestore — active listeners will reflect it immediately.</span>
          </div>
        )}

        {/* Write Error Alert */}
        {sendError && (
          <div className="bg-rose-50/80 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-400/25 text-rose-800 dark:text-rose-200 rounded-2xl p-4 flex items-start gap-3 text-xs animate-in fade-in">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-rose-900 dark:text-rose-200">Firestore Write Failed</div>
              <div className="font-mono text-[11px] mt-1 break-all bg-rose-100/70 dark:bg-rose-950/50 p-2 rounded-lg">{sendError}</div>
            </div>
          </div>
        )}
      </div>

      {/* Subscription Error Alert */}
      {subError && (
        <div className="bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-400/25 text-amber-900 dark:text-amber-200 rounded-2xl p-4 flex items-start justify-between gap-3 text-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Live Listener Notice</div>
              <div className="font-mono text-[11px] mt-1 bg-amber-100/70 dark:bg-amber-950/50 p-2 rounded-lg">{subError}</div>
            </div>
          </div>
          <button
            onClick={() => {
              setSubError(null);
              setRetryCount(c => c + 1);
            }}
            className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-semibold shrink-0 transition flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Live Pings Stream */}
      <div className="studio-bento rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 font-display">
            <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <span>Live Received Pings</span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 font-mono-num">
              · {pings.length} recorded
            </span>
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" /> Firestore live stream
          </span>
        </div>

        {pings.length === 0 ? (
          <div className="studio-inset text-center py-12 rounded-2xl text-slate-400">
            <Activity className="w-9 h-9 mx-auto mb-2 opacity-40" />
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-300">No pings recorded yet</p>
            <p className="text-[11px] text-slate-400 mt-1">Dispatch a test ping above to verify live synchronization.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/70 dark:divide-white/[0.07] border border-slate-200/75 dark:border-white/[0.08] rounded-2xl overflow-hidden">
            {pings.map((p) => {
              const isThisDevice = p.deviceId === deviceId;
              return (
                <div
                  key={p.id}
                  className={`p-3.5 sm:p-4 flex items-center justify-between transition-colors ${
                    isThisDevice ? 'bg-blue-50/60 dark:bg-blue-500/[0.08]' : 'hover:bg-slate-50/70 dark:hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isThisDevice ? 'bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400' : 'bg-slate-100 dark:bg-white/[0.06] text-slate-500 dark:text-slate-400'}`}>
                      <Smartphone className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-slate-100 text-sm truncate">{p.deviceLabel}</span>
                        {isThisDevice && (
                          <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                            · Current Device
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-400 mt-0.5 truncate">ID: {p.deviceId}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-3">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 font-mono-num">{formatAgo(p.timestamp)}</div>
                    <div className="text-[11px] text-slate-400 font-mono-num mt-0.5">
                      {new Date(p.timestamp).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Internal Sync Error Log */}
      {recentErrors.length > 0 && (
        <div className="bg-slate-900/95 text-slate-200 rounded-2xl p-5 border border-white/10 shadow-lg space-y-3">
          <h3 className="text-xs font-bold text-rose-400 flex items-center gap-2 uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4 text-rose-400" />
            Recent Intercepted Sync Pipeline Errors ({recentErrors.length})
          </h3>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
            {recentErrors.map((err, idx) => (
              <div key={idx} className="bg-slate-800/80 p-3 rounded-xl text-xs font-mono border border-white/10">
                <div className="flex justify-between text-slate-400 mb-1">
                  <span className="text-amber-400 font-bold">[{err.operation}]</span>
                  <span className="font-mono-num">{new Date(err.timestamp).toLocaleTimeString()}</span>
                </div>
                <div className="text-rose-300 break-all">{err.error}</div>
                {err.code && <div className="text-slate-500 mt-0.5">Code: {err.code}</div>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
