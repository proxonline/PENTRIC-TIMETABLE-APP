
import React, { useState, useEffect, useRef, Component, ErrorInfo, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import './index.css';
import { Auth } from "./components/Auth";
import { TeacherDashboard } from "./components/TeacherDashboard";
import { AdminDashboard } from "./components/AdminDashboard";
import { PublicTimetable } from "./components/PublicTimetable";
import { AboutUsModal } from "./components/AboutUsModal";
import { TutorialOverlay } from "./components/TutorialOverlay";
import { DeveloperConsoleModal } from "./components/DeveloperConsoleModal";
import { storage } from "./services/storage";
import { applyColorModeToDocument, getSavedColorMode } from "./services/themeMode";
import { School } from "./types";
import { X, Sparkles, Users, Info, Heart, Code2, Cpu, Lightbulb, WifiOff, Globe, ArrowRight, ShieldCheck, Calendar, Bell, RefreshCw, AlertOctagon, Terminal, Router, Cloud, CheckCircle2 } from "lucide-react";

const OTA_ACADEMY_SCHOOL: School = {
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
};

const App = () => {
  const [role, setRole] = useState<'TEACHER' | 'ADMIN' | null>(null);

  // OTA Total Academy Gold Loading Screen on initial launch
  const [showOtaSplash, setShowOtaSplash] = useState(true);
  const [isSplashFading, setIsSplashFading] = useState(false);
  const splashTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [retryTimer, setRetryTimer] = useState(15);
  
  // New UI States
  const [showAbout, setShowAbout] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showPublicView, setShowPublicView] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isStorageReady, setIsStorageReady] = useState(storage.isReady());
  const [showDeveloperConsole, setShowDeveloperConsole] = useState(false);

  useEffect(() => {
    // Global developer hotkey: Shift + Alt + Delete (or Backspace / Del / Shift+Alt+D fallback)
    const handleKeyDown = (e: KeyboardEvent) => {
      const isShift = e.shiftKey;
      const isAlt = e.altKey;
      
      const isDelete = 
        e.key === 'Delete' || 
        e.key === 'Del' || 
        e.code === 'Delete' || 
        e.key === 'Backspace' || 
        e.code === 'Backspace' || 
        e.keyCode === 46 || 
        e.keyCode === 8 ||
        e.key?.toLowerCase() === 'd'; // Shift + Alt + D as safe fallback if OS blocks Delete

      if (isShift && isAlt && isDelete) {
        e.preventDefault();
        e.stopPropagation();
        setShowDeveloperConsole(prev => !prev);
      }
    };

    const handleCustomTrigger = () => setShowDeveloperConsole(true);

    window.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('open-developer-console', handleCustomTrigger);
    (window as any).openDevConsole = () => setShowDeveloperConsole(true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('open-developer-console', handleCustomTrigger);
      delete (window as any).openDevConsole;
    };
  }, []);

  useEffect(() => {
    // Clean up any legacy dynamic style element and apply saved color mode (light | dark)
    const existingDynamicStyle = document.getElementById('ota-dynamic-theme-style');
    if (existingDynamicStyle) {
      existingDynamicStyle.remove();
    }
    document.documentElement.removeAttribute('data-theme');
    document.body.style.backgroundColor = '';
    document.body.style.color = '';
    applyColorModeToDocument(getSavedColorMode());

    storage.setCurrentSchool(OTA_ACADEMY_SCHOOL);

    const fadeTimer = setTimeout(() => {
      setIsSplashFading(true);
    }, 2350);
    const hideTimer = setTimeout(() => {
      setShowOtaSplash(false);
      setIsSplashFading(false);
    }, 2900);
    splashTimersRef.current = [fadeTimer, hideTimer];

    const onReadyCallback = () => {
        setIsStorageReady(true);
        if (storage.isAdminLoggedIn()) {
          setRole('ADMIN');
        } else if (storage.getLoggedInTeacherId()) {
          setRole('TEACHER');
        }
    };

    if (storage.isReady()) {
        onReadyCallback();
    } else {
        storage.onReady(onReadyCallback);
    }

    // Fail-safe timeout: Always unblock UI after 1200ms max
    const maxWaitTimer = setTimeout(() => {
        setIsStorageReady(true);
    }, 1200);

    // Storage Listener for "Live Sync" Visualization
    const unsub = storage.subscribe((showIndicator = true) => {
        if (showIndicator) {
            setIsSyncing(true);
            setTimeout(() => setIsSyncing(false), 800);
        }
    });

    // Network Listeners & Server Health Check
    const checkConnectivity = async () => {
      if (!navigator.onLine) {
        setIsOnline(false);
        return;
      }
      const isServerReachable = await storage.forceSync();
      setIsOnline(isServerReachable);
    };

    const handleOnline = () => {
      setIsOnline(true);
      checkConnectivity();
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial ping and lightweight offline-recovery check (SSE + CloudSync handle live updates)
    checkConnectivity();
    const unsubConn = storage.subscribeConnectionStatus((connected) => {
      if (connected && navigator.onLine) setIsOnline(true);
    });
    const syncInterval = setInterval(() => {
      if (!navigator.onLine) {
        setIsOnline(false);
        return;
      }
      if (!storage.cloudSync.isConnected) {
        storage.forceSync().then((ok) => {
          if (ok) setIsOnline(true);
        });
      }
    }, 20000);

    return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        splashTimersRef.current.forEach(t => clearTimeout(t));
        splashTimersRef.current = [];
        if (walkthroughTimer) clearTimeout(walkthroughTimer);
        clearTimeout(maxWaitTimer);
        clearInterval(syncInterval);
        unsubConn();
        unsub();
    };
  }, []);

  // Auto-Retry Countdown Effect
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (!isOnline) {
      setRetryTimer(15);
      interval = setInterval(() => {
        setRetryTimer((prev) => {
          if (prev <= 1) {
             window.location.reload();
             return 15;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isOnline]);

  const handleDismissSplash = () => {
    splashTimersRef.current.forEach(t => clearTimeout(t));
    splashTimersRef.current = [];
    setIsSplashFading(true);
    const quickHide = setTimeout(() => {
      setShowOtaSplash(false);
      setIsSplashFading(false);
    }, 420);
    splashTimersRef.current = [quickHide];
  };

  const handleLogout = () => {
    if (role === 'ADMIN') storage.setAdminSession(null);
    else storage.setTeacherSession(null);
    setRole(null);
  };

  const renderContent = () => {
    if (!isStorageReady) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-studio-grid text-slate-900 dark:text-slate-100 transition-colors">
                <div className="studio-bento rounded-3xl px-8 py-6 flex flex-col items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-blue-600/10 dark:bg-blue-500/15 border border-blue-600/20 dark:border-blue-400/25 flex items-center justify-center text-blue-600 dark:text-blue-400">
                        <RefreshCw className="w-5 h-5 animate-spin" />
                    </div>
                    <p className="text-xs font-semibold tracking-wide text-slate-600 dark:text-slate-300">Synchronizing workspace...</p>
                </div>
            </div>
        );
    }
    if (showPublicView) {
        return <PublicTimetable onBackToLogin={() => setShowPublicView(false)} />;
    }
    if (role === 'ADMIN') {
        return <AdminDashboard onLogout={handleLogout} />;
    } else if (role === 'TEACHER') {
        return <TeacherDashboard onLogout={handleLogout} />;
    } else {
        return <Auth onLogin={setRole} onSelectPublicView={() => setShowPublicView(true)} />;
    }
  };

  return (
      <>
        {/* Offline Banner Indicator */}
        {!isOnline && (
          <div className="fixed top-3 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-4xl z-[9999] bg-slate-900/95 dark:bg-slate-950/95 backdrop-blur-xl text-white px-4 py-2.5 rounded-2xl text-xs font-medium flex items-center justify-between gap-3 border border-amber-400/25 shadow-xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
                <WifiOff size={14} className="text-amber-300" />
              </div>
              <span className="truncate"><strong className="font-semibold text-amber-200">Offline Mode</strong> · Viewing cached records. Sync resumes automatically on reconnect.</span>
            </div>
            <button 
              onClick={async () => {
                const online = await storage.forceSync();
                setIsOnline(online || navigator.onLine);
              }} 
              className="bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/30 px-3 py-1.5 rounded-xl font-semibold text-[11px] transition flex items-center gap-1.5 shrink-0 cursor-pointer"
            >
              <RefreshCw size={12} className="animate-spin" /> Retry ({retryTimer}s)
            </button>
          </div>
        )}

        {/* OTA Total Academy Entrance Showcase */}
        {showOtaSplash && (
            <div
                onClick={handleDismissSplash}
                className={`fixed inset-0 z-[10000] ota-splash-canvas flex flex-col items-center justify-center overflow-hidden cursor-pointer transition-opacity duration-500 ${isSplashFading ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
                {/* Soft Atmospheric Ash-Blue Glow */}
                <div className="pointer-events-none absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[44rem] h-[44rem] rounded-full bg-gradient-to-b from-slate-400/15 via-blue-400/10 to-transparent blur-3xl" />

                <div className="relative flex flex-col items-center text-center px-6 sm:px-10 max-w-6xl w-full">
                    {/* Huge Monumental School Title */}
                    <h1 className="text-5xl sm:text-7xl md:text-8xl lg:text-[7.25rem] font-extrabold leading-[0.95] tracking-[-0.03em] uppercase font-display flex flex-wrap items-center justify-center gap-x-4 sm:gap-x-6 gap-y-2 mb-7 text-balance">
                        <span className="ota-title-word ota-delay-1">OTA</span>
                        <span className="ota-title-word ota-delay-2">Total</span>
                        <span className="ota-title-word ota-delay-3">Academy</span>
                    </h1>

                    {/* Minimal Ash-Blue Gradient Divider */}
                    <div className="ota-ash-rule w-56 sm:w-80 h-px bg-gradient-to-r from-transparent via-slate-300/45 to-transparent mb-7" />

                    {/* Large Motto Descending Sequentially */}
                    <p className="text-xl sm:text-3xl md:text-4xl font-semibold tracking-[-0.01em] flex flex-wrap items-center justify-center gap-x-2.5 sm:gap-x-3 gap-y-1 mb-8">
                        <span className="ota-motto-word ota-delay-4">Strictly</span>
                        <span className="ota-motto-word ota-delay-5">for</span>
                        <span className="ota-motto-word ota-delay-6">the</span>
                        <span className="ota-motto-word-accent ota-delay-7 font-extrabold">Serious</span>
                        <span className="ota-motto-word-accent ota-delay-8 font-extrabold">Minded</span>
                    </p>

                    {/* Quiet School Descriptor */}
                    <span className="ota-ash-caption text-xs sm:text-sm font-medium uppercase tracking-[0.28em] text-slate-300/75">
                        Junior &amp; Senior Secondary Academy
                    </span>
                </div>
            </div>
        )}

        {/* Tutorial Overlay */}
        {showTutorial && <TutorialOverlay onComplete={() => setShowTutorial(false)} />}
        
        {/* About Us Modal */}
        {showAbout && <AboutUsModal onClose={() => setShowAbout(false)} />}

        {/* Main App Content */}
        {renderContent()}
        
        {/* Persistent UI Elements */}
        
        {/* Cloud Sync Status (Bottom Left to keep top-right clean for controls) */}
        {!showOtaSplash && (
            <div className={`fixed bottom-5 left-5 z-[9000] transition-all duration-300 pointer-events-none ${isSyncing ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>
                <div className="studio-popover px-3.5 py-2 rounded-2xl flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <RefreshCw size={12} className="animate-spin"/> Syncing changes
                </div>
            </div>
        )}

        {/* Floating About Us Button (Only on Public / Auth Views, and cleanly hidden on mobile when logged in) */}
        {!showOtaSplash && !showAbout && !role && (
            <button 
                onClick={() => setShowAbout(true)}
                className="hidden sm:flex fixed bottom-5 right-5 z-[8000] studio-btn-ghost px-3.5 py-2 rounded-2xl font-semibold text-xs items-center gap-2.5 cursor-pointer"
            >
                <div className="w-6 h-6 rounded-lg bg-blue-600/10 dark:bg-blue-400/15 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                    <Info size={13}/> 
                </div>
                <span>About Pentric</span>
            </button>
        )}

        {/* Global Developer Console (Shift + Alt + Delete) */}
        <DeveloperConsoleModal
          isOpen={showDeveloperConsole}
          onClose={() => setShowDeveloperConsole(false)}
        />
      </>
  );
};

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, error: null };

  constructor(props: ErrorBoundaryProps) {
    super(props);
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[Application Error Caught]', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-studio-grid flex flex-col items-center justify-center p-6 text-center">
          <div className="studio-bento rounded-3xl p-8 max-w-md w-full flex flex-col items-center">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4 border border-amber-500/25">
              <AlertOctagon size={28} />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2 font-display">Workspace Recovery</h2>
            <p className="text-slate-500 dark:text-slate-400 text-sm mb-6 leading-relaxed">
              The timetable environment encountered a client refresh event. Your persistent records remain safely stored.
            </p>
            <button
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.reload();
              }}
              className="studio-btn-primary px-6 py-2.5 font-semibold rounded-xl text-sm cursor-pointer"
            >
              Reload Timetable System
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const container = document.getElementById("root")!;
let root = (container as any)._reactRoot;
if (!root) {
  root = createRoot(container);
  (container as any)._reactRoot = root;
}
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
