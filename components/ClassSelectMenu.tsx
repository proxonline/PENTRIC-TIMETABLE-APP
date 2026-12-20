import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ChevronDown, Check, Search, X } from 'lucide-react';
import { Class } from '../types';
import { ClassTierFilter, getClassGroupMeta, groupClassesByYear } from '../services/classGroups';

interface Props {
  classes: Class[];
  selectedClassId: string;
  onSelect: (classId: string) => void;
  className?: string;
  align?: 'left' | 'right';
}

export const ClassSelectMenu: React.FC<Props> = ({
  classes,
  selectedClassId,
  onSelect,
  className = '',
  align = 'left',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [tierFilter, setTierFilter] = useState<ClassTierFilter>('ALL');
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const selectedClass = useMemo(
    () => classes.find((c) => c.id === selectedClassId) || classes[0],
    [classes, selectedClassId]
  );

  const selectedMeta = useMemo(
    () => (selectedClass ? getClassGroupMeta(selectedClass) : null),
    [selectedClass]
  );

  const allGroups = useMemo(() => groupClassesByYear(classes), [classes]);

  const hasJunior = useMemo(() => allGroups.some((g) => g.tier === 'JUNIOR'), [allGroups]);
  const hasSenior = useMemo(() => allGroups.some((g) => g.tier === 'SENIOR'), [allGroups]);

  const visibleGroups = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return allGroups
      .filter((g) => tierFilter === 'ALL' || g.tier === tierFilter)
      .map((g) => ({
        ...g,
        classes: trimmed
          ? g.classes.filter((c) =>
              `${c.name} ${c.id} ${g.label}`.toLowerCase().includes(trimmed)
            )
          : g.classes,
      }))
      .filter((g) => g.classes.length > 0);
  }, [allGroups, tierFilter, query]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && classes.length > 8) {
      const id = setTimeout(() => searchRef.current?.focus(), 20);
      return () => clearTimeout(id);
    }
    if (!isOpen) {
      setQuery('');
    }
  }, [isOpen, classes.length]);

  const handleChoose = (classId: string) => {
    onSelect(classId);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className={`relative w-full md:w-auto ${className}`}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full md:min-w-[220px] flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border font-bold text-sm transition-colors cursor-pointer ${
          isOpen
            ? 'bg-white dark:bg-slate-800 border-blue-500 ring-2 ring-blue-500/20 text-slate-900 dark:text-white'
            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-800 dark:text-slate-100'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0">
          <span className="truncate">{selectedClass?.name || 'Select class'}</span>
          {selectedMeta && (
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
              {selectedMeta.label}
            </span>
          )}
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 text-slate-400 transition-transform duration-150 ${isOpen ? 'rotate-180 text-blue-600 dark:text-blue-400' : ''}`}
        />
      </button>

      {isOpen && (
        <div
          role="listbox"
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} mt-2 w-[min(92vw,390px)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-xl z-50 overflow-hidden`}
        >
          {/* Search + Level Filter */}
          {(classes.length > 8 || (hasJunior && hasSenior)) && (
            <div className="p-3 border-b border-slate-100 dark:border-slate-800 space-y-2.5 bg-slate-50/70 dark:bg-slate-900">
              {classes.length > 8 && (
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search class (e.g. JS2A, SS3)..."
                    className="w-full pl-8 pr-8 py-2 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              )}

              {hasJunior && hasSenior && (
                <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-slate-800 p-1 rounded-lg">
                  {([
                    { id: 'ALL', label: `All (${classes.length})` },
                    { id: 'JUNIOR', label: 'JSS (Junior)' },
                    { id: 'SENIOR', label: 'SSS (Senior)' },
                  ] as const).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setTierFilter(tab.id)}
                      className={`flex-1 py-1.5 px-2 rounded-md text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        tierFilter === tab.id
                          ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-blue-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Grouped Class Grid */}
          <div className="max-h-[340px] overflow-y-auto overscroll-contain p-3 space-y-3 custom-scrollbar">
            {visibleGroups.length === 0 ? (
              <div className="py-6 text-center text-xs font-semibold text-slate-400">
                No classes match &ldquo;{query}&rdquo;
              </div>
            ) : (
              visibleGroups.map((group) => (
                <div key={group.key} className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span
                      className={`text-[10px] font-extrabold uppercase tracking-wider ${
                        group.tier === 'JUNIOR'
                          ? 'text-blue-600 dark:text-blue-400'
                          : group.tier === 'SENIOR'
                            ? 'text-indigo-600 dark:text-indigo-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {group.label}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 tabular-nums">
                      {group.classes.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                    {group.classes.map((cls) => {
                      const isActive = cls.id === selectedClassId;
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onClick={() => handleChoose(cls.id)}
                          className={`flex items-center justify-center gap-1 px-2.5 py-2 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700 hover:border-blue-300 dark:hover:border-blue-500/50 hover:text-blue-700 dark:hover:text-white'
                          }`}
                        >
                          <span className="truncate">{cls.name}</span>
                          {isActive && <Check size={11} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
