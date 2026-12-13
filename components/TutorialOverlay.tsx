import React, { useState } from 'react';
import { storage } from '../services/storage';
import { ArrowRight, Check, Zap, Shield, Globe } from 'lucide-react';

interface Props {
    onComplete: () => void;
}

export const TutorialOverlay: React.FC<Props> = ({ onComplete }) => {
    const [step, setStep] = useState(0);

    const handleSkip = () => {
        storage.setAppWalkthroughSeen();
        onComplete();
    };

    const handleNext = () => {
        if (step < 3) setStep(step + 1);
        else {
            storage.setAppWalkthroughSeen();
            onComplete();
        }
    };

    const steps = [
        {
            eyebrow: "01 · Platform Overview",
            title: "Welcome to Pentric",
            desc: "An executive academic scheduling workspace crafted by PBFA INNOVATIONS AND TECHNOLOGY (pbfa.netlify.app).",
            icon: (
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-blue-600/25 border border-white/20">
                    <Zap size={28} />
                </div>
            )
        },
        {
            eyebrow: "02 · Role-Based Access",
            title: "Choose Your Workspace",
            desc: "Sign in as an Administrator to build master timetables, or as Faculty to manage classes, swaps, and staff collaboration.",
            icon: (
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-600 flex items-center justify-center text-white shadow-lg shadow-emerald-600/25 border border-white/20">
                    <Shield size={28} />
                </div>
            )
        },
        {
            eyebrow: "03 · Instant Synchronization",
            title: "Live Cloud Sync",
            desc: "Published schedules, slot overrides, and notifications propagate across connected school devices in real time.",
            icon: (
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center text-white shadow-lg shadow-indigo-600/25 border border-white/20">
                    <Globe size={28} />
                </div>
            )
        },
        {
            eyebrow: "04 · Ready to Begin",
            title: "Everything Is Ready",
            desc: "Select your school portal, sign in with your credentials, or open the public timetable view.",
            icon: (
                <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 dark:from-blue-600 dark:to-indigo-600 flex items-center justify-center text-white shadow-lg border border-white/20">
                    <Check size={28} />
                </div>
            )
        }
    ];

    return (
        <div className="fixed inset-0 z-[99999] bg-slate-950/60 dark:bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-300">
            <div className="studio-popover max-w-md w-full rounded-2xl sm:rounded-3xl p-5 sm:p-9 text-center relative overflow-hidden max-h-[92dvh] overflow-y-auto animate-in zoom-in-95 duration-200">
                <div className="absolute top-0 left-0 w-full h-1 bg-slate-200/70 dark:bg-white/10">
                    <div className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 transition-all duration-500" style={{ width: `${((step + 1) / 4) * 100}%` }}></div>
                </div>

                <button
                    type="button"
                    onClick={handleSkip}
                    className="absolute top-5 right-6 text-xs font-semibold text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                    Skip
                </button>

                <div className="flex justify-center mb-6 mt-3">
                    {steps[step].icon}
                </div>

                <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-600 dark:text-blue-400 mb-2">
                    {steps[step].eyebrow}
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3 tracking-tight font-display">
                    {steps[step].title}
                </h2>
                <p className="text-slate-500 dark:text-slate-400 text-sm leading-relaxed mb-8 min-h-[60px]">
                    {steps[step].desc}
                </p>

                <button 
                    onClick={handleNext}
                    className="studio-btn-primary w-full py-3.5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                    <span>{step === 3 ? "Enter Workspace" : "Continue"}</span>
                    <ArrowRight size={16}/>
                </button>
                
                <div className="mt-6 flex justify-center gap-2">
                    {[0,1,2,3].map(i => (
                        <button
                            key={i}
                            type="button"
                            onClick={() => setStep(i)}
                            aria-label={`Go to step ${i + 1}`}
                            className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${i === step ? 'bg-blue-600 dark:bg-blue-400 w-6' : 'bg-slate-200 dark:bg-slate-700 w-2 hover:bg-slate-300 dark:hover:bg-slate-600'}`}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
};
