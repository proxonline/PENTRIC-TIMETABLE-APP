import React, { useState, useEffect, useRef, useMemo } from 'react';
import { storage } from '../services/storage';
import { buildBellSchedule } from '../services/bellSchedule';
import { generatePDF, generateEntityCSV } from '../services/export_utils';
import { exportTimetableElementAsPng } from '../services/imageExport';
import { AppSettings, Class, JambAssignment, JambConfig, JambSubject, Room, Subject, Teacher, TimetableGrid as TGridType } from '../types';
import { ALL_SUBJECTS, DAYS } from '../constants';
import { projectJambOntoClassGrid } from '../services/jamb';
import { Calendar, School, ArrowLeft, Search, Clock, Sparkles, UserCheck, ShieldCheck, QrCode, X, Download, FileText, ClipboardList, Image as ImageIcon, ChevronDown } from 'lucide-react';
import QRCode from 'qrcode';
import html2canvas from 'html2canvas';
import { ThemeToggle } from './ThemeToggle';
import { ClassSelectMenu } from './ClassSelectMenu';

const PUBLIC_TIMETABLE_QR_URL = 'https://pentric.onrender.com';

interface Props {
  onBackToLogin: () => void;
}

const SUBJECT_COLORS: Record<string, string> = {
  MTH: 'bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-200 border-blue-200 dark:border-blue-400/30',
  ENG: 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 border-indigo-200 dark:border-indigo-400/30',
  PHY: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 border-emerald-200 dark:border-emerald-400/30',
  CHM: 'bg-teal-50 dark:bg-teal-500/15 text-teal-700 dark:text-teal-200 border-teal-200 dark:border-teal-400/30',
  BIO: 'bg-green-50 dark:bg-green-500/15 text-green-700 dark:text-green-200 border-green-200 dark:border-green-400/30',
  GOV: 'bg-purple-50 dark:bg-purple-500/15 text-purple-700 dark:text-purple-200 border-purple-200 dark:border-purple-400/30',
  LIT: 'bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-200 dark:border-violet-400/30',
  ACC: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-200 border-amber-200 dark:border-amber-400/30',
  ECO: 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200 border-rose-200 dark:border-rose-400/30',
};

export const PublicTimetable: React.FC<Props> = ({ onBackToLogin }) => {
  const currentSchool = storage.getCurrentSchool() || { name: 'OTA Total Academy', code: 'OTA' };
  const [classes, setClasses] = useState<Class[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>(() => storage.getSubjects());
  const [teachers, setTeachers] = useState<Teacher[]>(() => storage.getTeachers());
  const [rooms, setRooms] = useState<Room[]>(() => storage.getRooms());
  const [settings, setSettings] = useState<AppSettings>(() => storage.getSettings());
  const [jambConfig, setJambConfig] = useState<JambConfig>(() => storage.getJambConfig());
  const [jambSubjects, setJambSubjects] = useState<JambSubject[]>(() => storage.getJambSubjects());
  const [jambAssignments, setJambAssignments] = useState<JambAssignment[]>(() => storage.getJambAssignments());
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [grid, setGrid] = useState<TGridType | null>(null);
  const [meta, setMeta] = useState(() => storage.getTimetableMetadata());
  const [showQRModal, setShowQRModal] = useState(false);
  const [showDownloadMenu, setShowDownloadMenu] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const timetableTableRef = useRef<HTMLDivElement>(null);
  const downloadMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const K = storage.KEYS;
    let vClasses = storage.getKeyVersion(K.CLASSES);
    let vSubjects = storage.getKeyVersion(K.SUBJECTS);
    let vTeachers = storage.getKeyVersion(K.TEACHERS);
    let vRooms = storage.getKeyVersion(K.ROOMS);
    let vGrid = storage.getKeyVersion(K.TIMETABLE);
    let vMeta = storage.getKeyVersion(K.TIMETABLE_METADATA);
    let vSettings = storage.getKeyVersion(K.SETTINGS);
    let vJambConfig = storage.getKeyVersion(K.JAMB_CONFIG);
    let vJambSubjects = storage.getKeyVersion(K.JAMB_SUBJECTS);
    let vJambAssignments = storage.getKeyVersion(K.JAMB_ASSIGNMENTS);

    const clsList = storage.getClasses();
    setClasses(clsList);
    setSubjects(storage.getSubjects());
    setTeachers(storage.getTeachers());
    setRooms(storage.getRooms());
    setSettings(storage.getSettings());
    setJambConfig(storage.getJambConfig());
    setJambSubjects(storage.getJambSubjects());
    setJambAssignments(storage.getJambAssignments());
    if (clsList && clsList.length > 0 && clsList[0]?.id) {
      setSelectedClassId(clsList[0].id);
    }
    setGrid(storage.getTimetable());
    setMeta(storage.getTimetableMetadata());

    const unsub = storage.subscribe(() => {
      const nextGrid = storage.getKeyVersion(K.TIMETABLE);
      const nextClasses = storage.getKeyVersion(K.CLASSES);
      const nextSubjects = storage.getKeyVersion(K.SUBJECTS);
      const nextTeachers = storage.getKeyVersion(K.TEACHERS);
      const nextRooms = storage.getKeyVersion(K.ROOMS);
      const nextMeta = storage.getKeyVersion(K.TIMETABLE_METADATA);
      const nextSettings = storage.getKeyVersion(K.SETTINGS);
      const nextJambConfig = storage.getKeyVersion(K.JAMB_CONFIG);
      const nextJambSubjects = storage.getKeyVersion(K.JAMB_SUBJECTS);
      const nextJambAssignments = storage.getKeyVersion(K.JAMB_ASSIGNMENTS);
      if (nextGrid !== vGrid) {
        vGrid = nextGrid;
        setGrid(storage.getTimetable());
      }
      if (nextClasses !== vClasses) {
        vClasses = nextClasses;
        setClasses(storage.getClasses());
      }
      if (nextSubjects !== vSubjects) {
        vSubjects = nextSubjects;
        setSubjects(storage.getSubjects());
      }
      if (nextTeachers !== vTeachers) {
        vTeachers = nextTeachers;
        setTeachers(storage.getTeachers());
      }
      if (nextRooms !== vRooms) {
        vRooms = nextRooms;
        setRooms(storage.getRooms());
      }
      if (nextMeta !== vMeta) {
        vMeta = nextMeta;
        setMeta(storage.getTimetableMetadata());
      }
      if (nextSettings !== vSettings) {
        vSettings = nextSettings;
        setSettings(storage.getSettings());
      }
      if (nextJambConfig !== vJambConfig) {
        vJambConfig = nextJambConfig;
        setJambConfig(storage.getJambConfig());
      }
      if (nextJambSubjects !== vJambSubjects) {
        vJambSubjects = nextJambSubjects;
        setJambSubjects(storage.getJambSubjects());
      }
      if (nextJambAssignments !== vJambAssignments) {
        vJambAssignments = nextJambAssignments;
        setJambAssignments(storage.getJambAssignments());
      }
    });
    return () => { unsub(); };
  }, []);

  useEffect(() => {
    if (!showDownloadMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setShowDownloadMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showDownloadMenu]);

  useEffect(() => {
    if (showQRModal && canvasRef.current) {
      QRCode.toCanvas(canvasRef.current, PUBLIC_TIMETABLE_QR_URL, { width: 220, margin: 2 }).catch(() => {});
    }
  }, [showQRModal]);

  const subjectMap = useMemo(() => {
    const map = new Map<string, Subject>();
    for (const s of ALL_SUBJECTS) map.set(s.id, s);
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  const getSubjectName = (id: string) => {
    if (id === 'FREE') return 'FREE';
    if (id === 'WORSHIP') return 'Worship / Devotion';
    const s = subjectMap.get(id);
    return s ? s.name : id;
  };

  const roomMap = useMemo(() => {
    const map = new Map<string, Room>();
    for (const r of rooms) map.set(r.id, r);
    return map;
  }, [rooms]);

  const projectedGrid = useMemo(() => {
    if (!jambConfig.enabled || jambAssignments.length === 0) return grid;
    return projectJambOntoClassGrid({
      baseGrid: grid,
      config: jambConfig,
      jambSubjects,
      assignments: jambAssignments,
      classes,
      settings,
    });
  }, [grid, jambConfig, jambSubjects, jambAssignments, classes, settings]);

  const selectedClass = useMemo(() => classes.find(c => c.id === selectedClassId), [classes, selectedClassId]);
  const classData = projectedGrid && selectedClassId ? projectedGrid[selectedClassId] : null;
  const bellSchedule = useMemo(() => buildBellSchedule(settings), [settings]);
  const gridColumns = bellSchedule.columns;
  const displaySchoolName = settings.schoolName || currentSchool.name;

  const handleDownloadPDF = () => {
    if (!projectedGrid || !selectedClassId) return;
    setShowDownloadMenu(false);
    generatePDF(
      projectedGrid,
      selectedClassId,
      'CLASS',
      displaySchoolName,
      settings.currentTerm || '',
      classes,
      subjects,
      teachers,
      rooms,
      settings
    );
  };

  const handleDownloadCSV = () => {
    if (!projectedGrid || !selectedClassId) return;
    setShowDownloadMenu(false);
    generateEntityCSV(
      projectedGrid,
      selectedClassId,
      'CLASS',
      displaySchoolName,
      settings.currentTerm || '',
      classes,
      subjects,
      teachers,
      rooms,
      settings
    );
  };

  const handleDownloadPNG = async () => {
    if (!timetableTableRef.current || !selectedClassId) return;
    setShowDownloadMenu(false);
    setIsExportingPng(true);
    setExportNotice(null);
    try {
      const displayClassName = selectedClass?.name || selectedClassId;
      const classLabel = displayClassName.replace(/[^a-zA-Z0-9_-]/g, '_');
      await exportTimetableElementAsPng({
        element: timetableTableRef.current,
        filename: `Timetable_${classLabel}_${Date.now()}.png`,
        html2canvasFn: html2canvas,
        title: `${displayClassName} Timetable`,
        subtitle: `${displaySchoolName} • ${settings.currentTerm || ''}`.trim(),
      });
      setExportNotice({ type: 'success', message: 'Timetable image saved.' });
      setTimeout(() => setExportNotice(null), 3500);
    } catch {
      setExportNotice({ type: 'error', message: 'Could not save image on this device. Try PDF instead.' });
      setTimeout(() => setExportNotice(null), 5000);
    } finally {
      setIsExportingPng(false);
    }
  };

  return (
    <div className="relative min-h-screen text-slate-900 dark:text-slate-100 font-sans p-3 sm:p-4 md:p-8 transition-colors duration-200">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 bg-[#f4f6fb] dark:bg-[#050814] bg-studio-grid transform-gpu" />
      <div className="relative z-10">
      {/* Top Navigation */}
      <div className="max-w-7xl mx-auto mb-5 sm:mb-6 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 bg-white dark:bg-slate-900 p-4 sm:p-6 rounded-2xl shadow-sm border border-slate-200/90 dark:border-slate-800">
        <div className="flex items-start sm:items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onBackToLogin}
              className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white transition flex items-center justify-center cursor-pointer shrink-0"
              title="Back to Staff Login"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-xs shrink-0">
                  <School className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </div>
                <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight truncate">{displaySchoolName}</h1>
                {!grid || meta.revisionId === 0 || meta.status === 'DRAFT' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-500/30 shrink-0">
                    <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                    Draft #{meta.revisionId ?? 0}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 shrink-0">
                    <ShieldCheck className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                    Rev #{meta.revisionId}
                  </span>
                )}
              </div>
              <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium mt-0.5 truncate">
                {!grid || meta.revisionId === 0 || meta.status === 'DRAFT'
                  ? 'No Published Timetable Yet'
                  : 'Published Timetable'}
              </p>
            </div>
          </div>
          <div className="md:hidden shrink-0">
            <ThemeToggle />
          </div>
        </div>

        {/* Class Selection Dropdown, Download Menu, QR Code & Top-Right Theme Toggle */}
        <div className="flex flex-col md:flex-row md:items-center gap-2.5 sm:gap-3 w-full md:w-auto md:justify-end">
          <div className="w-full md:w-auto md:order-2 flex items-center gap-2">
            <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider hidden md:inline">Class:</label>
            <ClassSelectMenu
              classes={classes}
              selectedClassId={selectedClassId}
              onSelect={setSelectedClassId}
              align="right"
            />
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto md:order-1">
            {classData && (
              <div className="relative flex-1 md:flex-initial" ref={downloadMenuRef}>
                <button
                  type="button"
                  onClick={() => setShowDownloadMenu(prev => !prev)}
                  disabled={isExportingPng}
                  className="w-full md:w-auto flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer whitespace-nowrap disabled:opacity-60"
                  title="Download Class Timetable"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{isExportingPng ? 'Saving...' : 'Download'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${showDownloadMenu ? 'rotate-180' : ''}`} />
                </button>

                {showDownloadMenu && (
                  <div className="absolute left-0 md:left-auto md:right-0 mt-2 w-56 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-200 dark:border-slate-700 py-2 z-50">
                    <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-800 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      {selectedClass?.name || selectedClassId} Export
                    </div>
                    <button
                      type="button"
                      onClick={handleDownloadPDF}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <FileText className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span>Download PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadCSV}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <ClipboardList className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span>Download CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadPNG}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <ImageIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>Save PNG Image</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              onClick={() => setShowQRModal(true)}
              className="flex-1 md:flex-initial flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2.5 bg-gradient-to-r from-blue-50 to-indigo-50 dark:from-blue-500/15 dark:to-indigo-500/15 text-blue-700 dark:text-blue-300 hover:from-blue-100 hover:to-indigo-100 font-bold text-xs rounded-xl border border-blue-200 dark:border-blue-400/30 transition cursor-pointer whitespace-nowrap"
              title="Scan or Share Timetable QR Code"
            >
              <QrCode className="w-4 h-4 shrink-0" />
              <span>Share QR</span>
            </button>
          </div>

          <div className="hidden md:block md:order-3 shrink-0">
            <ThemeToggle />
          </div>
        </div>
      </div>

      {/* Main Timetable Content */}
      <div className="max-w-7xl mx-auto">
        {selectedClass && classData && meta.status !== 'DRAFT' && meta.revisionId > 0 && (
          <div className="mb-4 flex items-center justify-between flex-wrap gap-3 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 p-4 sm:p-5 rounded-2xl text-white shadow-sm">
            <div>
              <span className="text-[11px] uppercase tracking-wider font-extrabold text-blue-100">Active Schedule</span>
              <h2 className="text-lg sm:text-xl font-bold text-white">{selectedClass.name} Timetable</h2>
            </div>
            <div className="flex items-center gap-2 bg-white/15 backdrop-blur-xs px-3 py-1.5 rounded-xl border border-white/20 text-xs font-bold text-white">
              <ShieldCheck className="w-4 h-4 text-cyan-200" /> Official Academic Schedule
            </div>
          </div>
        )}

        {!classData ? (
          <div className="bg-white dark:bg-slate-900 rounded-xl p-12 text-center border border-slate-200 dark:border-slate-800">
            <Sparkles className="w-10 h-10 text-blue-500 dark:text-blue-400 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-slate-800 dark:text-white mb-1">No Schedule Available</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">A timetable has not yet been published for this class.</p>
          </div>
        ) : (
          <div ref={timetableTableRef} className="overflow-x-auto overscroll-x-contain rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs custom-scrollbar">
            <table className="w-full border-separate border-spacing-0 text-left">
              <thead>
                <tr className="bg-slate-100 dark:bg-slate-800 text-[11px] font-extrabold text-slate-600 dark:text-slate-300 uppercase tracking-wider">
                  <th className="p-2 sm:p-3.5 sticky left-0 z-20 transform-gpu bg-slate-200 dark:bg-slate-800 border-b border-r border-slate-200 dark:border-slate-700 w-16 sm:w-24 text-center">Day</th>
                  {gridColumns.map((col, i) => (
                    <th key={i} className="p-2 sm:p-3.5 border-b border-r border-slate-200 dark:border-slate-700 min-w-[96px] sm:min-w-[130px] text-center last:border-r-0">
                      {col.type === 'PERIOD' ? (
                        <div>
                          <div className="text-xs font-black text-slate-800 dark:text-slate-100">{col.label}</div>
                          <div className="text-[10px] font-semibold text-slate-400 dark:text-slate-400 font-mono mt-0.5">{col.time}</div>
                        </div>
                      ) : (
                        <div className="py-0.5 flex flex-col items-center gap-0.5">
                          <span className="inline-block whitespace-nowrap text-[10px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 rounded-md border border-amber-300 dark:border-amber-500/30">
                            {col.label}
                          </span>
                          <span className="text-[10px] font-semibold text-amber-600/80 dark:text-amber-400/80 font-mono whitespace-nowrap">
                            {col.time}
                          </span>
                        </div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-xs">
                {DAYS.map((day, d) => (
                  <tr key={day} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                    <td className={`sticky left-0 z-10 transform-gpu p-2 sm:p-3.5 font-black text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border-r border-slate-200 dark:border-slate-700 text-center uppercase tracking-wider ${d < DAYS.length - 1 ? 'border-b' : ''}`}>
                      {day.substring(0, 3)}
                    </td>
                    {gridColumns.map((col, i) => {
                      if (col.type === 'BREAK') {
                        return (
                          <td key={i} className={`bg-slate-50 dark:bg-[#111827] border-r border-slate-100 dark:border-slate-800 text-center p-2 ${d < DAYS.length - 1 ? 'border-b' : ''}`}>
                            <div className="h-16 flex items-center justify-center opacity-50 text-amber-600 dark:text-amber-400 text-[10px] font-black uppercase tracking-widest">
                              {col.label}
                            </div>
                          </td>
                        );
                      }

                      const cell = classData?.[d]?.[col.index!];
                      const isJambCell = Boolean(cell?.isJamb);
                      const isJambSharedCell = Boolean(cell?.isJambShared);
                      const subName = cell ? (cell._displaySubject || getSubjectName(cell.subjectId)) : '';
                      const roomLabel = cell?.roomId ? (roomMap.get(cell.roomId)?.name || cell.roomId) : '';
                      const sharedLabel = isJambSharedCell
                        ? (cell?.sharedClassNames?.join(' + ') || cell?._displayClass || '')
                        : '';
                      const styleClass = isJambCell
                        ? isJambSharedCell
                          ? 'bg-violet-50 dark:bg-[#26163a] text-violet-950 dark:text-violet-100 border-violet-300 dark:border-violet-400/60'
                          : 'bg-indigo-50 dark:bg-[#12203b] text-indigo-950 dark:text-indigo-100 border-indigo-300 dark:border-indigo-400/60'
                        : (cell && SUBJECT_COLORS[cell.subjectId] ? SUBJECT_COLORS[cell.subjectId] : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700');

                      return (
                        <td key={i} className={`p-2 border-r border-slate-100 dark:border-slate-800 h-20 text-center relative last:border-r-0 ${d < DAYS.length - 1 ? 'border-b' : ''}`}>
                          {cell ? (
                            <div
                              title={
                                isJambCell
                                  ? `${subName}${sharedLabel ? ` (Shared: ${sharedLabel})` : ''}${cell.jambTimeLabel ? ` • ${cell.jambTimeLabel}` : ''}`
                                  : undefined
                              }
                              className={`min-h-20 h-full w-full rounded-lg p-2 border flex flex-col justify-between gap-1 ${
                                cell.subjectId === 'FREE' ? 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500' : styleClass
                              }`}
                            >
                              {(isJambCell || cell.isDouble || (cell.isSubstitute && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP')) && (
                                <div className="flex items-center justify-center flex-wrap gap-1 min-h-[16px]">
                                  {isJambCell && (
                                    <span
                                      className={`text-[8px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded text-white shrink-0 ${
                                        isJambSharedCell ? 'bg-violet-600' : 'bg-indigo-600'
                                      }`}
                                    >
                                      {isJambSharedCell ? 'JAMB • Shared' : 'JAMB'}
                                    </span>
                                  )}
                                  {cell.isDouble && (
                                    <span className="bg-blue-600 text-white text-[8px] font-bold px-1 rounded shrink-0">
                                      2X
                                    </span>
                                  )}
                                  {cell.isSubstitute && cell.subjectId !== 'FREE' && cell.subjectId !== 'WORSHIP' && (
                                    <span className="inline-flex items-center gap-0.5 bg-amber-500 text-white text-[8px] font-bold px-1.5 py-0.5 rounded-md truncate max-w-full" title="Substitute Assigned">
                                      <UserCheck className="w-2.5 h-2.5 shrink-0" /> substitute today
                                    </span>
                                  )}
                                </div>
                              )}
                              <div className="font-extrabold text-[12px] leading-tight truncate my-auto">
                                {subName}
                              </div>
                              {(sharedLabel || roomLabel) && (
                                <div className="text-[9px] font-semibold opacity-85 truncate">
                                  {sharedLabel || roomLabel}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="h-full w-full rounded-lg border border-dashed border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-300 dark:text-slate-600">
                              -
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* QR CODE MODAL */}
      </div>
      {showQRModal && (
        <div className="fixed inset-0 z-[100] bg-slate-950/60 dark:bg-slate-950/80 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 sm:p-8 max-w-sm w-full text-center shadow-lg relative border border-slate-200 dark:border-slate-800 max-h-[90dvh] overflow-y-auto">
            <button
              onClick={() => setShowQRModal(false)}
              className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="w-12 h-12 bg-blue-50 dark:bg-blue-500/15 text-blue-600 dark:text-blue-400 rounded-xl flex items-center justify-center mx-auto mb-4">
              <QrCode className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-slate-900 dark:text-white mb-1">Live Timetable QR</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">Scan with any smartphone camera to open this schedule on mobile</p>
            <div className="p-4 bg-white rounded-xl border border-slate-200 inline-block mb-6">
              <canvas ref={canvasRef} className="mx-auto rounded-lg"></canvas>
            </div>
            <p className="text-[11px] text-slate-400 font-mono break-all">{PUBLIC_TIMETABLE_QR_URL}</p>
          </div>
        </div>
      )}

      {exportNotice && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[120] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-lg border ${
            exportNotice.type === 'success'
              ? 'bg-emerald-600 text-white border-emerald-500'
              : 'bg-rose-600 text-white border-rose-500'
          }`}
          role="status"
        >
          {exportNotice.message}
        </div>
      )}
    </div>
  );
};
