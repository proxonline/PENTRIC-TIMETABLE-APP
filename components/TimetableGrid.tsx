import React, { useMemo } from 'react';
import { AppSettings, Teacher, Room, Subject, TimetableGrid as TGridType } from '../types';
import { DAYS, ALL_SUBJECTS } from '../constants';
import { storage } from '../services/storage';
import { buildBellSchedule } from '../services/bellSchedule';
import { Lock, Clock, BookOpen, Calendar, AlertTriangle } from 'lucide-react';

interface Props {
  timetable: TGridType | null;
  classId: string;
  onCellClick?: (d: number, p: number) => void;
  isEditable?: boolean;
  isLoading?: boolean;
  teachers?: Teacher[];
  rooms?: Room[];
  subjects?: Subject[];
  settings?: AppSettings;
  themeVariant?: 'light' | 'dark_purple' | 'dark_cyan';
}

const SUBJECT_COLOR_BY_KEY: Record<string, string> = {
  MTH: 'bg-gradient-to-br from-blue-50 to-indigo-50/90 text-blue-950 border-blue-200/90 hover:from-blue-100/80 hover:to-indigo-100/80',
  MATH: 'bg-gradient-to-br from-blue-50 to-indigo-50/90 text-blue-950 border-blue-200/90 hover:from-blue-100/80 hover:to-indigo-100/80',
  ENG: 'bg-gradient-to-br from-indigo-50 to-violet-50/90 text-indigo-950 border-indigo-200/90 hover:from-indigo-100/80 hover:to-violet-100/80',
  ENGL: 'bg-gradient-to-br from-indigo-50 to-violet-50/90 text-indigo-950 border-indigo-200/90 hover:from-indigo-100/80 hover:to-violet-100/80',
  PHY: 'bg-gradient-to-br from-emerald-50 to-teal-50/90 text-emerald-950 border-emerald-200/90 hover:from-emerald-100/80 hover:to-teal-100/80',
  PHYS: 'bg-gradient-to-br from-emerald-50 to-teal-50/90 text-emerald-950 border-emerald-200/90 hover:from-emerald-100/80 hover:to-teal-100/80',
  CHM: 'bg-gradient-to-br from-teal-50 to-cyan-50/90 text-teal-950 border-teal-200/90 hover:from-teal-100/80 hover:to-cyan-100/80',
  CHEM: 'bg-gradient-to-br from-teal-50 to-cyan-50/90 text-teal-950 border-teal-200/90 hover:from-teal-100/80 hover:to-cyan-100/80',
  BIO: 'bg-gradient-to-br from-green-50 to-emerald-50/90 text-green-950 border-green-200/90 hover:from-green-100/80 hover:to-emerald-100/80',
  BIOL: 'bg-gradient-to-br from-green-50 to-emerald-50/90 text-green-950 border-green-200/90 hover:from-green-100/80 hover:to-emerald-100/80',
  GOV: 'bg-gradient-to-br from-slate-100 to-purple-50/60 text-slate-900 border-slate-300/80 hover:from-slate-200/70',
  GOVE: 'bg-gradient-to-br from-slate-100 to-purple-50/60 text-slate-900 border-slate-300/80 hover:from-slate-200/70',
  LIT: 'bg-gradient-to-br from-sky-50 to-cyan-50/90 text-sky-950 border-sky-200/90 hover:from-sky-100/80 hover:to-cyan-100/80',
  LITE: 'bg-gradient-to-br from-sky-50 to-cyan-50/90 text-sky-950 border-sky-200/90 hover:from-sky-100/80 hover:to-cyan-100/80',
  ACC: 'bg-gradient-to-br from-amber-50 to-orange-50/85 text-amber-950 border-amber-200/90 hover:from-amber-100/80 hover:to-orange-100/80',
  ACCO: 'bg-gradient-to-br from-amber-50 to-orange-50/85 text-amber-950 border-amber-200/90 hover:from-amber-100/80 hover:to-orange-100/80',
  ECO: 'bg-gradient-to-br from-rose-50 to-pink-50/85 text-rose-950 border-rose-200/90 hover:from-rose-100/80 hover:to-pink-100/80',
  ECON: 'bg-gradient-to-br from-rose-50 to-pink-50/85 text-rose-950 border-rose-200/90 hover:from-rose-100/80 hover:to-pink-100/80',
  DGT: 'bg-gradient-to-br from-cyan-50 to-sky-50/90 text-cyan-950 border-cyan-200/90 hover:from-cyan-100/80 hover:to-sky-100/80',
  CIVI: 'bg-gradient-to-br from-stone-100 to-amber-50/50 text-stone-900 border-stone-200 hover:bg-stone-200/70',
  BUSI: 'bg-gradient-to-br from-orange-50 to-amber-50/85 text-orange-950 border-orange-200/90 hover:from-orange-100/80',
};

const DARK_SUBJECT_COLOR_BY_KEY: Record<string, string> = {
  MTH: 'bg-gradient-to-br from-violet-500/25 to-indigo-500/15 text-violet-100 border-violet-400/40 hover:from-violet-500/35',
  MATH: 'bg-gradient-to-br from-violet-500/25 to-indigo-500/15 text-violet-100 border-violet-400/40 hover:from-violet-500/35',
  ENG: 'bg-gradient-to-br from-indigo-500/25 to-blue-500/15 text-indigo-100 border-indigo-400/40 hover:from-indigo-500/35',
  ENGL: 'bg-gradient-to-br from-indigo-500/25 to-blue-500/15 text-indigo-100 border-indigo-400/40 hover:from-indigo-500/35',
  PHY: 'bg-gradient-to-br from-emerald-500/25 to-teal-500/15 text-emerald-100 border-emerald-400/40 hover:from-emerald-500/35',
  PHYS: 'bg-gradient-to-br from-emerald-500/25 to-teal-500/15 text-emerald-100 border-emerald-400/40 hover:from-emerald-500/35',
  CHM: 'bg-gradient-to-br from-teal-500/25 to-cyan-500/15 text-teal-100 border-teal-400/40 hover:from-teal-500/35',
  CHEM: 'bg-gradient-to-br from-teal-500/25 to-cyan-500/15 text-teal-100 border-teal-400/40 hover:from-teal-500/35',
  BIO: 'bg-gradient-to-br from-green-500/25 to-emerald-500/15 text-green-100 border-green-400/40 hover:from-green-500/35',
  BIOL: 'bg-gradient-to-br from-green-500/25 to-emerald-500/15 text-green-100 border-green-400/40 hover:from-green-500/35',
  GOV: 'bg-gradient-to-br from-purple-500/25 to-fuchsia-500/15 text-purple-100 border-purple-400/40 hover:from-purple-500/35',
  GOVE: 'bg-gradient-to-br from-purple-500/25 to-fuchsia-500/15 text-purple-100 border-purple-400/40 hover:from-purple-500/35',
  LIT: 'bg-gradient-to-br from-sky-500/25 to-cyan-500/15 text-sky-100 border-sky-400/40 hover:from-sky-500/35',
  LITE: 'bg-gradient-to-br from-sky-500/25 to-cyan-500/15 text-sky-100 border-sky-400/40 hover:from-sky-500/35',
  ACC: 'bg-gradient-to-br from-amber-500/25 to-orange-500/15 text-amber-100 border-amber-400/40 hover:from-amber-500/35',
  ACCO: 'bg-gradient-to-br from-amber-500/25 to-orange-500/15 text-amber-100 border-amber-400/40 hover:from-amber-500/35',
  ECO: 'bg-gradient-to-br from-rose-500/25 to-pink-500/15 text-rose-100 border-rose-400/40 hover:from-rose-500/35',
  ECON: 'bg-gradient-to-br from-rose-500/25 to-pink-500/15 text-rose-100 border-rose-400/40 hover:from-rose-500/35',
  DGT: 'bg-gradient-to-br from-cyan-500/25 to-sky-500/15 text-cyan-100 border-cyan-400/40 hover:from-cyan-500/35',
  CIVI: 'bg-gradient-to-br from-fuchsia-500/25 to-purple-500/15 text-fuchsia-100 border-fuchsia-400/40 hover:from-fuchsia-500/35',
  BUSI: 'bg-gradient-to-br from-orange-500/25 to-amber-500/15 text-orange-100 border-orange-400/40 hover:from-orange-500/35',
};

function getSubjectStyle(subjectId: string, subjectCode?: string, isDark?: boolean): string {
  const map = isDark ? DARK_SUBJECT_COLOR_BY_KEY : SUBJECT_COLOR_BY_KEY;
  if (map[subjectId]) return map[subjectId];
  const upperCode = (subjectCode || '').toUpperCase();
  if (upperCode && map[upperCode]) return map[upperCode];
  const prefix = (subjectId || '').split('_')[0].toUpperCase();
  if (map[prefix]) return map[prefix];
  return isDark
    ? 'bg-purple-500/15 text-slate-100 border-purple-400/35 hover:bg-purple-500/25'
    : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100/80';
}

export const TimetableGrid: React.FC<Props> = React.memo(({
  timetable,
  classId,
  onCellClick,
  isLoading,
  teachers: propsTeachers,
  rooms: propsRooms,
  subjects: propsSubjects,
  settings: propsSettings,
  themeVariant = 'light',
}) => {
  const teachers = useMemo(() => propsTeachers || storage.getTeachers(), [propsTeachers]);
  const rooms = useMemo(() => propsRooms || storage.getRooms(), [propsRooms]);
  const configuredSubjects = useMemo(() => propsSubjects || storage.getSubjects(), [propsSubjects]);
  const effectiveSettings = useMemo(() => propsSettings || storage.getSettings(), [propsSettings]);

  const { gridColumns } = useMemo(() => {
    const bellSchedule = buildBellSchedule(effectiveSettings);
    const cols = bellSchedule.columns.map(col => ({
      ...col,
      sub: col.label.includes('SHORT')
        ? `${bellSchedule.shortBreak.duration} MIN`
        : col.label.includes('LUNCH')
          ? `${bellSchedule.lunchBreak.duration} MIN`
          : '',
    }));
    return { gridColumns: cols };
  }, [effectiveSettings]);

  const subjectMap = useMemo(() => {
    const m = new Map<string, Subject>();
    for (const s of ALL_SUBJECTS) m.set(s.id, s);
    for (const s of configuredSubjects) m.set(s.id, s);
    return m;
  }, [configuredSubjects]);

  const teacherLastNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of teachers) {
      m.set(t.id, t.name.split(' ').pop() || 'Staff');
    }
    return m;
  }, [teachers]);

  const roomMap = useMemo(() => {
    const m = new Map<string, Room>();
    for (const r of rooms) m.set(r.id, r);
    return m;
  }, [rooms]);

  const classData = timetable ? timetable[classId] : null;

  const isDark = themeVariant !== 'light';
  const isPurpleDark = themeVariant === 'dark_purple';
  const darkSurface = isPurpleDark
    ? 'bg-[#0E091C]/85 border-purple-400/25'
    : 'bg-[#061322]/85 border-cyan-400/25';
  const darkHeaderRow = isPurpleDark
    ? 'bg-[#170F2D]/95 border-purple-400/25 text-purple-200'
    : 'bg-[#0A1D33]/95 border-cyan-400/25 text-cyan-200';
  const darkStickyCol = isPurpleDark
    ? 'bg-[#150D29]/95 border-purple-400/25 text-purple-100'
    : 'bg-[#091A2E]/95 border-cyan-400/25 text-cyan-100';
  const darkCellBorder = isPurpleDark ? 'border-purple-400/20' : 'border-cyan-400/20';

  if (isLoading) {
    return (
      <div className={`overflow-hidden rounded-2xl border p-4 ${isDark ? darkSurface : 'bg-white border-slate-200'}`}>
        <div className={`h-12 rounded-xl mb-3 ${isDark ? 'bg-white/10' : 'bg-slate-100'}`}></div>
        {[1, 2, 3, 4, 5].map(i => (
          <div key={i} className="flex gap-2 mb-2">
            <div className={`w-16 h-20 rounded-lg ${isDark ? 'bg-white/10' : 'bg-slate-100'}`}></div>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(j => (
              <div key={j} className={`flex-1 h-20 rounded-lg ${isDark ? 'bg-white/5' : 'bg-slate-50'}`}></div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  const resolveSubject = (id: string) => subjectMap.get(id);

  const getSubjectName = (id: string) => {
    if (id === 'FREE') return 'FREE';
    if (id === 'WORSHIP') return 'Worship';
    if (id.includes('(') && id.includes(')')) return id;
    const s = subjectMap.get(id);
    return s ? s.name : id;
  };

  const getTeacherNames = (cell: any) => {
    if (cell.teacherId === 'SYSTEM') return '';
    const ids = cell.teacherIds && cell.teacherIds.length > 0 ? cell.teacherIds : [cell.teacherId];
    return ids.map((id: string) => teacherLastNameMap.get(id) || 'Staff').join(' / ');
  };

  if (!classData) return (
    <div
      className={`flex flex-col items-center justify-center h-64 border border-dashed rounded-2xl p-8 text-center ${
        isDark ? `${darkSurface} text-slate-200` : 'border-slate-200 bg-slate-50/70'
      }`}
    >
      <div
        className={`w-12 h-12 rounded-xl border flex items-center justify-center mb-3 ${
          isPurpleDark
            ? 'bg-violet-500/20 border-violet-400/30 text-violet-300'
            : isDark
              ? 'bg-cyan-500/20 border-cyan-400/30 text-cyan-300'
              : 'bg-blue-50 border-blue-100 text-blue-600'
        }`}
      >
        <Calendar className="w-5 h-5" />
      </div>
      <h3 className={`text-base font-bold mb-1 ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>No Schedule Published</h3>
      <p className={`text-xs max-w-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
        No timetable slots have been published for this view yet.
      </p>
    </div>
  );

  return (
    <div className="space-y-2">
      <div
        className={`md:hidden flex items-center justify-between text-[11px] font-semibold px-3 py-2 rounded-xl border ${
          isDark ? `${darkSurface} text-slate-200` : 'text-slate-600 bg-slate-100 border-slate-200'
        }`}
      >
        <span className="flex items-center gap-1.5">
          <Clock size={12} className={isPurpleDark ? 'text-violet-400 shrink-0' : isDark ? 'text-cyan-400 shrink-0' : 'text-blue-600 shrink-0'} />
          <span>Swipe horizontally to view P1 to P8</span>
        </span>
        <span className={`text-[10px] font-bold tabular-nums ${isPurpleDark ? 'text-violet-300' : isDark ? 'text-cyan-300' : 'text-blue-700'}`}>
          8 Periods
        </span>
      </div>
      <div className={`overflow-x-auto rounded-xl border relative custom-scrollbar ${isDark ? darkSurface : 'border-slate-200 bg-white'}`}>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className={`border-b text-[11px] font-semibold uppercase tracking-wider ${isDark ? darkHeaderRow : 'bg-slate-50 border-slate-200 text-slate-600'}`}>
              <th className={`p-2.5 sticky left-0 z-20 border-r w-16 text-center ${isDark ? darkStickyCol : 'bg-slate-100 border-slate-200'}`}>Day</th>
              {gridColumns.map((col, i) => (
                <th
                  key={i}
                  className={`p-2 border-r ${col.type === 'BREAK' ? 'min-w-[66px] w-16' : 'min-w-[88px] xl:min-w-[96px]'} text-center last:border-r-0 ${isDark ? darkCellBorder : 'border-slate-200'}`}
                >
                  {col.type === 'PERIOD' ? (
                    <div>
                      <div className={`text-xs font-bold ${isDark ? 'text-slate-50' : 'text-slate-900'}`}>{col.label}</div>
                      <div className={`text-[10px] font-medium font-mono tabular-nums mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{col.time}</div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-1">
                      <span className={`text-[9px] font-bold tracking-wider leading-tight ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                        {col.label}
                      </span>
                      <span className={`text-[9px] font-mono tabular-nums mt-0.5 ${isDark ? 'text-amber-400/80' : 'text-amber-600'}`}>{col.sub}</span>
                    </div>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={`divide-y text-xs ${isDark ? (isPurpleDark ? 'divide-purple-400/15' : 'divide-cyan-400/15') : 'divide-slate-200/80'}`}>
            {DAYS.map((day, d) => (
              <tr key={day} className={`transition-colors ${isDark ? 'hover:bg-white/[0.03]' : 'hover:bg-slate-50/40'}`}>
                <td className={`sticky left-0 z-10 p-2.5 font-bold border-r text-center uppercase tracking-wide ${isDark ? darkStickyCol : 'text-slate-800 bg-slate-50 border-slate-200'}`}>
                  {day.substring(0, 3)}
                </td>
                {gridColumns.map((col, i) => {
                  if (col.type === 'BREAK') {
                    return (
                      <td key={i} className={`border-r text-center p-2 ${isDark ? `bg-amber-500/5 ${darkCellBorder}` : 'bg-amber-50/30 border-slate-200/70'}`}>
                        <div className={`h-16 flex items-center justify-center text-[10px] font-bold tracking-widest uppercase ${isDark ? 'text-amber-300/60' : 'text-amber-700/50'}`}>
                          {col.label.split(' ')[0]}
                        </div>
                      </td>
                    );
                  }

                  const rawCell = classData?.[d]?.[col.index!];
                  const cell = (rawCell && rawCell.classId && rawCell.classId !== classId && classId !== 'MY_SCHEDULE') ? null : rawCell;
                  const isWorship = cell?.subjectId === 'WORSHIP';
                  const subObj = cell ? resolveSubject(cell.subjectId) : undefined;
                  const subName = cell ? (isWorship ? 'Worship' : ((cell as any)?._displaySubject || getSubjectName(cell.subjectId))) : '';
                  const teacherName = cell && !isWorship ? getTeacherNames(cell) : '';
                  const displayClass = (cell as any)?._displayClass;
                  const clashTypes = (((cell as any)?._clashTypes) || []) as (
                    | 'INTER_CLASH'
                    | 'EXTRA_CLASH_MULTI_TEACHER'
                    | 'EXTRA_CLASH_MULTI_SUBJECT'
                  )[];
                  const clashMessages = (((cell as any)?._clashMessages) || []) as string[];
                  const interclashClasses = (((cell as any)?._interclashClasses) || []) as {
                    classId: string;
                    className: string;
                    subjectId: string;
                    subjectName: string;
                  }[];
                  const hasInterclash = clashTypes.includes('INTER_CLASH');
                  const hasExtraclash =
                    clashTypes.includes('EXTRA_CLASH_MULTI_TEACHER') ||
                    clashTypes.includes('EXTRA_CLASH_MULTI_SUBJECT');
                  const hasClash = hasInterclash || hasExtraclash;
                  const clashBadgeLabel =
                    hasInterclash && hasExtraclash
                      ? 'INTER + EXTRA'
                      : hasInterclash
                        ? 'INTERCLASH'
                        : 'EXTRA CLASH';
                  const roomObj = cell?.roomId ? roomMap.get(cell.roomId) : null;
                  const roomLabel = roomObj ? roomObj.name : cell?.roomId;
                  const isJambCell = Boolean(cell?.isJamb);
                  const isJambSharedCell = Boolean(cell?.isJambShared);
                  const isViewOnlyCell = Boolean(cell?.isViewOnly);
                  const styleClass = isWorship
                    ? isDark
                      ? 'bg-amber-500/20 text-amber-100 border-amber-400/40 font-bold'
                      : 'bg-amber-50 text-amber-900 border-amber-200 font-bold'
                    : hasInterclash
                      ? isDark
                        ? 'bg-rose-950/85 text-rose-100 border-rose-400 ring-2 ring-rose-500/80'
                        : 'bg-rose-50 text-rose-950 border-rose-500 ring-2 ring-rose-500/70'
                      : hasExtraclash
                        ? isDark
                          ? 'bg-orange-950/80 text-orange-100 border-orange-400 ring-2 ring-orange-500/80'
                          : 'bg-orange-50 text-orange-950 border-orange-500 ring-2 ring-orange-500/70'
                        : isJambCell
                          ? isDark
                            ? isJambSharedCell
                              ? 'bg-gradient-to-br from-violet-500/30 to-fuchsia-500/20 text-violet-100 border-violet-400/60'
                              : 'bg-gradient-to-br from-indigo-500/30 to-sky-500/20 text-indigo-100 border-indigo-400/60'
                            : isJambSharedCell
                              ? 'bg-gradient-to-br from-violet-50 to-fuchsia-50 text-violet-950 border-violet-300'
                              : 'bg-gradient-to-br from-indigo-50 to-sky-50 text-indigo-950 border-indigo-300'
                          : (cell ? getSubjectStyle(cell.subjectId, subObj?.code, isDark) : '');

                  return (
                    <td
                      key={i}
                      onClick={() => onCellClick && onCellClick(d, col.index!)}
                      className={`p-1.5 border-r min-h-20 h-20 text-center relative transition-colors last:border-r-0 ${isDark ? darkCellBorder : 'border-slate-200/70'} ${
                        onCellClick ? (isDark ? 'cursor-pointer hover:bg-white/5' : 'cursor-pointer hover:bg-blue-50/50') : ''
                      }`}
                    >
                      {cell ? (
                        <div
                          title={
                            clashMessages.length > 0
                              ? clashMessages.join('\n')
                              : isJambCell
                                ? `${subName}${isJambSharedCell ? ` (Shared: ${cell.sharedClassNames?.join(' + ') || displayClass})` : ''}${isViewOnlyCell ? ' — Viewing only' : ''}${cell.jambTimeLabel ? ` • ${cell.jambTimeLabel}` : ''}`
                                : undefined
                          }
                          className={`min-h-full h-full w-full rounded-lg p-2 border flex flex-col justify-between transition-colors relative ${
                            cell.subjectId === 'FREE'
                              ? isDark
                                ? 'bg-white/5 border-white/10 text-slate-400'
                                : 'bg-slate-50 border-slate-200/70 text-slate-400'
                              : styleClass
                          }`}
                        >
                          {cell.isManual && !isWorship && !hasClash && (
                            <div
                              data-export-hide="true"
                              className={`absolute top-1 right-1 ${isDark ? 'text-amber-300' : 'text-amber-600'}`}
                              title="Manual Lock"
                            >
                              <Lock className="w-3 h-3" />
                            </div>
                          )}
                          {cell.isDouble && !hasClash && (
                            <div
                              className={`absolute top-1 left-1 text-white text-[8px] font-bold px-1 rounded ${
                                isPurpleDark ? 'bg-violet-600' : isDark ? 'bg-cyan-600' : 'bg-blue-600'
                              }`}
                              title="Double Period"
                            >
                              2X
                            </div>
                          )}
                          {isJambCell && !hasClash && (
                            <div className="flex flex-wrap items-center justify-center gap-0.5 mb-0.5">
                              <span
                                className={`text-[7px] font-extrabold uppercase tracking-wider px-1 py-0.5 rounded text-white ${
                                  isJambSharedCell ? 'bg-violet-600' : 'bg-indigo-600'
                                }`}
                              >
                                {isJambSharedCell ? 'JAMB • Shared' : 'JAMB'}
                              </span>
                              {isViewOnlyCell && (
                                <span className="text-[7px] font-bold uppercase px-1 py-0.5 rounded bg-slate-600/80 text-white">
                                  View
                                </span>
                              )}
                            </div>
                          )}
                          {hasClash && (
                            <div
                              className={`inline-flex items-center justify-center gap-1 self-center px-1.5 py-0.5 rounded text-[8px] font-extrabold uppercase tracking-wider text-white mb-0.5 ${
                                hasInterclash ? 'bg-rose-600' : 'bg-orange-600'
                              }`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>{clashBadgeLabel}</span>
                            </div>
                          )}
                          {cell.lessonNote && (
                            <div
                              className={`absolute bottom-1 right-1 text-white p-0.5 rounded ${
                                isPurpleDark ? 'bg-violet-600' : isDark ? 'bg-cyan-600' : 'bg-blue-600'
                              }`}
                              title="Lesson Note attached"
                            >
                              <BookOpen className="w-2.5 h-2.5" />
                            </div>
                          )}

                          <div className={`font-bold text-[11px] leading-tight truncate ${hasClash || isJambCell ? '' : 'mt-0.5'} ${isWorship ? (isDark ? 'text-amber-200 tracking-wide uppercase' : 'text-amber-800 tracking-wide uppercase') : ''}`}>
                            {subName}
                          </div>

                          {cell.subjectId !== 'FREE' && (
                            <div className="text-[10px] font-semibold opacity-90 font-mono tabular-nums mt-0.5 flex flex-col">
                              {isWorship ? (
                                <span className={`text-[9px] font-semibold ${isDark ? 'text-amber-200/80' : 'text-amber-700'}`}>Non-Teaching</span>
                              ) : interclashClasses.length > 1 ? (
                                <div className="flex flex-col gap-0.5 text-[9px] leading-tight">
                                  {interclashClasses.map((occ, idx) => (
                                    <span key={`${occ.classId}-${occ.subjectId}-${idx}`} className="truncate font-bold">
                                      {occ.className}: {occ.subjectName}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <>
                                  <span className="truncate">{displayClass || teacherName}</span>
                                  {isJambCell && displayClass && teacherName && (
                                    <span className="text-[9px] opacity-80 truncate">{teacherName}</span>
                                  )}
                                  {roomLabel && (
                                    <span className={`text-[9px] font-bold truncate ${isPurpleDark ? 'text-violet-300' : isDark ? 'text-cyan-300' : 'text-blue-700'}`}>
                                      {roomLabel}
                                    </span>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div
                          className={`h-full w-full rounded-lg border border-dashed flex items-center justify-center transition-colors ${
                            isDark
                              ? 'border-white/15 hover:border-purple-400/50 text-slate-500'
                              : 'border-slate-200 hover:border-blue-300 text-slate-300'
                          }`}
                        >
                          <span className="text-[10px] font-medium">—</span>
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
    </div>
  );
});

