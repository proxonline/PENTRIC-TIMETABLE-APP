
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

const SPLASH_WORDS = ['OTA', 'Total', 'Academy'] as const;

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
    }, 2150);
    const hideTimer = setTimeout(() => {
      setShowOtaSplash(false);
      setIsSplashFading(false);
    }, 2550);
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
    let syncBadgeTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = storage.subscribe((showIndicator = true) => {
        if (showIndicator) {
            setIsSyncing(true);
            if (syncBadgeTimer) clearTimeout(syncBadgeTimer);
            syncBadgeTimer = setTimeout(() => setIsSyncing(false), 800);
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
        clearTimeout(maxWaitTimer);
        if (syncBadgeTimer) clearTimeout(syncBadgeTimer);
        clearInterval(syncInterval);
        unsubConn();
        unsub();
    };
  }, []);

  // Auto-Retry Countdown Effect (lightweight sync retry instead of full page reload)
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    if (!isOnline) {
      setRetryTimer(15);
      interval = setInterval(() => {
        setRetryTimer((prev) => {
          if (prev <= 1) {
             storage.cloudSync.reconnectSSE();
             storage.forceSync().then((ok) => {
               if (ok && navigator.onLine) setIsOnline(true);
             }).catch(() => {});
             return 15;
          }
          return prev - 1;
        });
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [isOnline]);

  useEffect(() => {
    if (!showOtaSplash) return;
    const onSkipKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        handleDismissSplash();
      }
    };
    window.addEventListener('keydown', onSkipKey);
    return () => window.removeEventListener('keydown', onSkipKey);
  }, [showOtaSplash]);

  const handleDismissSplash = () => {
    splashTimersRef.current.forEach(t => clearTimeout(t));
    splashTimersRef.current = [];
    setIsSplashFading(true);
    const quickHide = setTimeout(() => {
      setShowOtaSplash(false);
      setIsSplashFading(false);
    }, 320);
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
            <div className="min-h-screen flex items-center justify-center bg-studio-grid text-slate-900 dark:text-slate-100 transition-colors px-6">
                <div className="flex flex-col items-center gap-4 text-center max-w-xs w-full">
                    <span className="text-lg font-bold tracking-tight font-display text-slate-900 dark:text-slate-100">
                        OTA Total Academy
                    </span>
                    <div className="w-40 h-0.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden relative">
                        <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-gradient-to-r from-blue-600/30 via-sky-500 to-blue-600/30 ota-loader-sweep" />
                    </div>
                    <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Preparing your workspace
                    </p>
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
          <div className="fixed top-3 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-4xl z-[9999] bg-slate-900/95 dark:bg-slate-950/95 backdrop-blur-xl text-white px-3.5 sm:px-4 py-2.5 rounded-2xl text-xs font-medium flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 border border-amber-400/25 shadow-xl">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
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

        {/* OTA Total Academy Entrance */}
        {showOtaSplash && (
            <div
                onClick={handleDismissSplash}
                role="presentation"
                className={`fixed inset-0 z-[10000] ota-splash-canvas flex flex-col items-center justify-center overflow-hidden cursor-pointer transition-[opacity,transform] duration-400 ease-out px-5 select-none ${
                  isSplashFading ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'
                }`}
            >
                <div aria-hidden="true" className="absolute inset-0 ota-splash-atmosphere pointer-events-none" />
                <div aria-hidden="true" className="absolute inset-0 ota-splash-grid pointer-events-none" />

                <div className="relative z-10 flex flex-col items-center text-center max-w-5xl w-full">
                    <h1 className="text-4xl sm:text-6xl md:text-7xl lg:text-8xl font-extrabold leading-[1.08] tracking-tight font-display mb-5">
                        <span className="sr-only">OTA Total Academy</span>
                        <span aria-hidden="true" className="inline-flex flex-wrap items-center justify-center gap-x-[0.28em] gap-y-1">
                            {SPLASH_WORDS.map((word, wordIdx) => {
                                const priorLetters = SPLASH_WORDS.slice(0, wordIdx).reduce((sum, w) => sum + w.length, 0);
                                return (
                                    <span key={word} className="inline-flex whitespace-nowrap">
                                        {word.split('').map((char, charIdx) => {
                                            const letterIndex = priorLetters + charIdx;
                                            return (
                                                <span key={`${word}-${charIdx}`} className="ota-splash-letter-slot">
                                                    <span
                                                        className="ota-splash-letter"
                                                        style={{ animationDelay: `${120 + letterIndex * 44}ms` }}
                                                    >
                                                        {char}
                                                    </span>
                                                </span>
                                            );
                                        })}
                                    </span>
                                );
                            })}
                        </span>
                    </h1>

                    <div
                        aria-hidden="true"
                        className="ota-splash-rule w-28 sm:w-44 h-px bg-gradient-to-r from-transparent via-sky-300/80 to-transparent mb-5"
                    />

                    <p className="ota-splash-subtitle text-sm sm:text-lg md:text-xl font-medium tracking-wide text-slate-300/95 max-w-xl">
                        Strictly for the Serious Minded
                    </p>

                    <div
                        aria-hidden="true"
                        className="ota-splash-progress-track mt-10 w-36 sm:w-48 h-px rounded-full bg-slate-400/20 overflow-hidden"
                    >
                        <div className="ota-splash-progress-bar h-full w-full bg-gradient-to-r from-slate-300/40 via-sky-300/90 to-slate-300/40" />
                    </div>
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
        
        {/* Cloud Sync Status (Bottom-right when signed in so it never overlaps sidebar Sign Out) */}
        {!showOtaSplash && (
            <div className={`fixed bottom-4 ${role ? 'right-4' : 'left-4 sm:bottom-5 sm:left-5'} z-[9000] transition-all duration-300 pointer-events-none ${isSyncing ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2'}`}>
                <div className="studio-popover px-3.5 py-2 rounded-2xl flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <RefreshCw size={12} className="animate-spin"/> Syncing changes
                </div>
            </div>
        )}

        {/* Floating About Us Button (Only on Public / Auth Views, hidden on small screens) */}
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
