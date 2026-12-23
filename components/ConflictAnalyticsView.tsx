import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  DoorOpen,
  Lightbulb,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  User,
  Users,
  X
} from 'lucide-react';
import { DAYS, TIMETABLE_CONFIG } from '../constants';
import { useThemeMode } from '../services/themeMode';
import { storage } from '../services/storage';
import { buildBellSchedule } from '../services/bellSchedule';
import { AppSettings, Class, Conflict, Room, Subject, Teacher, TimetableGrid } from '../types';
import {
  buildConflictAnalyticsData,
  ConflictFilterKind,
  SlotConflictBucket,
  SlotConflictItem
} from '../services/conflictAnalytics';

interface ConflictAnalyticsViewProps {
  grid: TimetableGrid | null;
  draftGrid: TimetableGrid | null;
  hasDraft: boolean;
  classes: Class[];
  teachers: Teacher[];
  subjects: Subject[];
  rooms?: Room[];
  onJumpToClassInSchedule: (classId: string, useDraft?: boolean) => void;
  onRequestConflictFix?: (conflict: Conflict) => void;
  conflictFixes?: Record<string, string>;
  loadingFixId?: string | null;
  settings?: AppSettings;
}

interface TooltipState {
  visible: boolean;
  x: number;
  y: number;
  title: string;
  lines: string[];
}

export const ConflictAnalyticsView: React.FC<ConflictAnalyticsViewProps> = ({
  grid,
  draftGrid,
  hasDraft,
  classes,
  teachers,
  subjects,
  rooms = [],
  onJumpToClassInSchedule,
  onRequestConflictFix,
  conflictFixes = {},
  loadingFixId = null,
  settings
}) => {
  const { isDark } = useThemeMode();
  const effectiveSettings = useMemo(() => settings || storage.getSettings(), [settings]);
  const bellPeriods = useMemo(() => buildBellSchedule(effectiveSettings).periods, [effectiveSettings]);

  const [liveTarget, setLiveTarget] = useState<'PUBLISHED' | 'DRAFT'>(() => (hasDraft && draftGrid ? 'DRAFT' : 'PUBLISHED'));
  const [filterKind, setFilterKind] = useState<ConflictFilterKind>('ALL');
  const [barGroupMode, setBarGroupMode] = useState<'DAY' | 'CLASS'>('DAY');
  const [selectedSlot, setSelectedSlot] = useState<{ day: number; period: number } | null>(null);
  const [selectedClassFilter, setSelectedClassFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const inspectorRef = useRef<HTMLDivElement>(null);

  const activeLiveGrid = useMemo(() => {
    if (liveTarget === 'DRAFT' && draftGrid) return draftGrid;
    return grid || draftGrid || null;
  }, [liveTarget, draftGrid, grid]);

  const analytics = useMemo(
    () =>
      buildConflictAnalyticsData(
        activeLiveGrid,
        classes,
        teachers,
        subjects,
        rooms,
        effectiveSettings
      ),
    [activeLiveGrid, classes, teachers, subjects, rooms, effectiveSettings]
  );

  // Filtered counts & items based on category + optional class filter
  const filterBucketCount = (bucket: SlotConflictBucket): number => {
    if (filterKind === 'INTER_CLASH') return bucket.interclashCount;
    if (filterKind === 'EXTRA_CLASH') return bucket.extraclashTeacherCount + bucket.extraclashSubjectCount;
    if (filterKind === 'ROOM_CLASH') return bucket.roomClashCount;
    return bucket.totalCritical;
  };

  const filterBucketCriticalCount = (bucket: SlotConflictBucket): number => {
    return filterBucketCount(bucket);
  };

  const filteredItems = useMemo(() => {
    let items = analytics.allItems;
    if (selectedSlot) {
      items = items.filter(i => i.day === selectedSlot.day && i.period === selectedSlot.period);
    }
    if (filterKind !== 'ALL') {
      items = items.filter(i => i.category === filterKind);
    }
    if (selectedClassFilter) {
      items = items.filter(
        i => i.classId === selectedClassFilter || (i.classIds && i.classIds.includes(selectedClassFilter))
      );
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      items = items.filter(i => {
        const haystack = [
          i.kindLabel,
          i.dayLabel,
          i.periodLabel,
          i.periodTime,
          i.plainSummary,
          i.message,
          ...i.classNames,
          ...i.teacherNames,
          ...i.subjectNames,
          ...i.roomNames
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      });
    }
    return items;
  }, [analytics.allItems, selectedSlot, filterKind, selectedClassFilter, searchQuery]);

  // --- D3 REFS & CONTAINER WIDTH TRACKING ---
  const heatmapWrapRef = useRef<HTMLDivElement>(null);
  const heatmapSvgRef = useRef<SVGSVGElement>(null);
  const stackedWrapRef = useRef<HTMLDivElement>(null);
  const stackedSvgRef = useRef<SVGSVGElement>(null);
  const contentionWrapRef = useRef<HTMLDivElement>(null);
  const contentionSvgRef = useRef<SVGSVGElement>(null);

  const [chartWidths, setChartWidths] = useState({ heatmap: 680, stacked: 520, contention: 520 });
  const [tooltip, setTooltip] = useState<TooltipState>({ visible: false, x: 0, y: 0, title: '', lines: [] });

  useEffect(() => {
    let rafId = 0;
    const updateWidths = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next = {
          heatmap: Math.max(360, heatmapWrapRef.current?.clientWidth || 680),
          stacked: Math.max(320, stackedWrapRef.current?.clientWidth || 520),
          contention: Math.max(320, contentionWrapRef.current?.clientWidth || 520)
        };
        setChartWidths(prev =>
          Math.abs(prev.heatmap - next.heatmap) >= 2 ||
          Math.abs(prev.stacked - next.stacked) >= 2 ||
          Math.abs(prev.contention - next.contention) >= 2
            ? next
            : prev
        );
      });
    };
    updateWidths();
    if (typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(rafId);
    const ro = new ResizeObserver(updateWidths);
    if (heatmapWrapRef.current) ro.observe(heatmapWrapRef.current);
    if (stackedWrapRef.current) ro.observe(stackedWrapRef.current);
    if (contentionWrapRef.current) ro.observe(contentionWrapRef.current);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [analytics.hasGrid]);

  // --- D3 CHART 1: WEEKLY TIMESLOT CONFLICT HEATMAP (DAYS x PERIODS) ---
  useEffect(() => {
    const svgEl = heatmapSvgRef.current;
    if (!svgEl) return;

    const width = chartWidths.heatmap;
    const height = 310;
    const margin = { top: 44, right: 20, bottom: 24, left: 94 };
    const innerW = Math.max(200, width - margin.left - margin.right);
    const innerH = Math.max(180, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', width).attr('height', height);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const periodIndices = d3.range(TIMETABLE_CONFIG.PERIODS_PER_DAY);
    const dayIndices = d3.range(TIMETABLE_CONFIG.DAYS_COUNT);

    const x = d3
      .scaleBand<number>()
      .domain(periodIndices)
      .range([0, innerW])
      .padding(0.1);

    const y = d3
      .scaleBand<number>()
      .domain(dayIndices)
      .range([0, innerH])
      .padding(0.12);

    const textMuted = isDark ? '#94a3b8' : '#64748b';
    const textPrimary = isDark ? '#f1f5f9' : '#0f172a';
    const cleanFill = isDark ? '#0f172a' : '#f8fafc';
    const cleanStroke = isDark ? '#1e293b' : '#e2e8f0';
    const worshipFill = isDark ? '#1e1b4b' : '#eef2ff';
    const worshipStroke = isDark ? '#3730a3' : '#c7d2fe';

    // Top X Axis (P1..P8 + time)
    const xHeader = g.append('g').attr('transform', 'translate(0, -10)');
    periodIndices.forEach(p => {
      const cx = (x(p) ?? 0) + x.bandwidth() / 2;
      xHeader
        .append('text')
        .attr('x', cx)
        .attr('y', -14)
        .attr('text-anchor', 'middle')
        .attr('fill', textPrimary)
        .attr('font-size', '11px')
        .attr('font-weight', '700')
        .text(bellPeriods[p]?.label || `P${p + 1}`);

      if (innerW > 460) {
        xHeader
          .append('text')
          .attr('x', cx)
          .attr('y', 0)
          .attr('text-anchor', 'middle')
          .attr('fill', textMuted)
          .attr('font-size', '9.5px')
          .attr('font-family', 'JetBrains Mono, monospace')
          .text(bellPeriods[p]?.time.replace(' – ', '-') || '');
      }
    });

    // Left Y Axis (Monday..Friday)
    const yAxis = g.append('g');
    dayIndices.forEach(d => {
      const cy = (y(d) ?? 0) + y.bandwidth() / 2;
      yAxis
        .append('text')
        .attr('x', -12)
        .attr('y', cy + 4)
        .attr('text-anchor', 'end')
        .attr('fill', textPrimary)
        .attr('font-size', '12px')
        .attr('font-weight', '600')
        .text(DAYS[d]);
    });

    // Flatten cells
    const cells: SlotConflictBucket[] = [];
    for (let d = 0; d < TIMETABLE_CONFIG.DAYS_COUNT; d++) {
      for (let p = 0; p < TIMETABLE_CONFIG.PERIODS_PER_DAY; p++) {
        cells.push(analytics.matrix[d][p]);
      }
    }

    const getCellFill = (b: SlotConflictBucket): string => {
      if (b.isWorshipSlot && filterBucketCount(b) === 0) return worshipFill;
      const count = filterBucketCount(b);
      if (count === 0) return cleanFill;
      if (b.interclashCount > 0 && (filterKind === 'ALL' || filterKind === 'INTER_CLASH')) {
        return count >= 2 ? (isDark ? '#991b1b' : '#dc2626') : isDark ? '#b91c1c' : '#ef4444';
      }
      if (
        b.extraclashTeacherCount + b.extraclashSubjectCount > 0 &&
        (filterKind === 'ALL' || filterKind === 'EXTRA_CLASH')
      ) {
        return count >= 2 ? (isDark ? '#c2410c' : '#ea580c') : isDark ? '#d97706' : '#f97316';
      }
      if (b.roomClashCount > 0 && (filterKind === 'ALL' || filterKind === 'ROOM_CLASH')) {
        return isDark ? '#6d28d9' : '#7c3aed';
      }
      return isDark ? '#b45309' : '#f59e0b';
    };

    const cellGroups = g
      .selectAll<SVGGElement, SlotConflictBucket>('g.slot-cell')
      .data(cells, d => `${d.day}-${d.period}`)
      .enter()
      .append('g')
      .attr('class', 'slot-cell')
      .attr('transform', d => `translate(${x(d.period) ?? 0}, ${y(d.day) ?? 0})`)
      .style('cursor', 'pointer');

    cellGroups
      .append('rect')
      .attr('class', 'slot-rect')
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 8)
      .attr('ry', 8)
      .attr('fill', d => getCellFill(d))
      .attr('stroke', d => {
        const count = filterBucketCount(d);
        if (count > 0) {
          const critCount = filterBucketCriticalCount(d);
          return critCount > 0 ? (isDark ? '#fca5a5' : '#7f1d1d') : (isDark ? '#fcd34d' : '#b45309');
        }
        return d.isWorshipSlot ? worshipStroke : cleanStroke;
      })
      .attr('stroke-width', 1);

    // Primary cell text (clash vs warn count, "Worship", or active classes count)
    cellGroups
      .append('text')
      .attr('x', x.bandwidth() / 2)
      .attr('y', y.bandwidth() / 2 + 1)
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'middle')
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('font-size', d => (filterBucketCount(d) > 0 ? '12px' : '10px'))
      .attr('font-weight', d => (filterBucketCount(d) > 0 ? '700' : '500'))
      .attr('fill', d => {
        if (filterBucketCount(d) > 0) return '#ffffff';
        if (d.isWorshipSlot) return isDark ? '#a5b4fc' : '#4338ca';
        return textMuted;
      })
      .text(d => {
        const count = filterBucketCount(d);
        if (count > 0) {
          return `${count} clash`;
        }
        if (d.isWorshipSlot) return 'Worship';
        if (!analytics.hasGrid) return '—';
        return `${d.activeLessonCount} cls`;
      });

    cellGroups
      .on('mouseenter', function (event, d) {
        const wrapRect = heatmapWrapRef.current?.getBoundingClientRect();
        const relX = wrapRect ? event.clientX - wrapRect.left : 20;
        const relY = wrapRect ? event.clientY - wrapRect.top : 20;
        const count = filterBucketCount(d);
        const lines: string[] = [
          `${d.activeLessonCount} classes scheduled · ${d.distinctTeachersCount} teachers active`
        ];
        if (d.totalCritical > 0) {
          lines.push(
            `${d.totalCritical} clash${d.totalCritical === 1 ? '' : 'es'} (${d.interclashCount} teacher · ${d.extraclashTeacherCount + d.extraclashSubjectCount} overlap · ${d.roomClashCount} room)`
          );
        }
        if (count > 0 && d.items[0]) {
          lines.push(d.items[0].plainSummary);
          if (d.items.length > 1) {
            lines.push(`+ ${d.items.length - 1} more — click this box to view all.`);
          }
        }
        setTooltip({
          visible: true,
          x: Math.min(Math.max(16, relX + 12), Math.max(16, width - 290)),
          y: Math.max(8, relY - 16),
          title: `${d.dayLabel} · ${d.periodLabel} (${d.periodTime})`,
          lines
        });
      })
      .on('mouseleave', () => {
        setTooltip(prev => ({ ...prev, visible: false }));
      })
      .on('click', (_event, d) => {
        setSelectedSlot(prev => {
          const next = prev && prev.day === d.day && prev.period === d.period ? null : { day: d.day, period: d.period };
          if (next) {
            setTimeout(() => inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
          }
          return next;
        });
      });
  }, [analytics, chartWidths.heatmap, isDark, filterKind, bellPeriods]);

  // Lightweight selection highlight update (avoids full SVG DOM teardown when clicking heatmap cells)
  useEffect(() => {
    const svgEl = heatmapSvgRef.current;
    if (!svgEl) return;
    const cleanStroke = isDark ? '#1e293b' : '#e2e8f0';
    const worshipStroke = isDark ? '#3730a3' : '#c7d2fe';
    d3.select(svgEl)
      .selectAll<SVGRectElement, SlotConflictBucket>('rect.slot-rect')
      .attr('stroke', d => {
        const isSel = selectedSlot && selectedSlot.day === d.day && selectedSlot.period === d.period;
        if (isSel) return isDark ? '#38bdf8' : '#0284c7';
        if (filterBucketCount(d) > 0) {
          const critCount = filterBucketCriticalCount(d);
          return critCount > 0 ? (isDark ? '#fca5a5' : '#7f1d1d') : (isDark ? '#fcd34d' : '#b45309');
        }
        return d.isWorshipSlot ? worshipStroke : cleanStroke;
      })
      .attr('stroke-width', d =>
        selectedSlot && selectedSlot.day === d.day && selectedSlot.period === d.period ? 2.5 : 1
      );
  }, [selectedSlot, analytics, chartWidths.heatmap, isDark, filterKind]);

  // --- D3 CHART 2: STACKED CONFLICT BREAKDOWN (BY DAY OR BY CLASS) ---
  useEffect(() => {
    const svgEl = stackedSvgRef.current;
    if (!svgEl) return;

    const width = chartWidths.stacked;
    const height = 270;
    const margin = { top: 20, right: 20, bottom: 38, left: barGroupMode === 'CLASS' ? 76 : 52 };
    const innerW = Math.max(180, width - margin.left - margin.right);
    const innerH = Math.max(140, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', width).attr('height', height);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const rawRows =
      barGroupMode === 'DAY'
        ? analytics.byDay.map(d => ({
            key: d.shortLabel,
            id: String(d.day),
            interclash: d.interclash,
            extraclash: d.extraclash,
            roomClash: d.roomClash,
            warning: d.warning,
            total: d.total
          }))
        : (analytics.byClass.filter(c => c.total > 0).length > 0
            ? analytics.byClass.filter(c => c.total > 0).slice(0, 8)
            : analytics.byClass.slice(0, 6)
          ).map(c => ({
            key: c.className,
            id: c.classId,
            interclash: c.interclash,
            extraclash: c.extraclash,
            roomClash: c.roomClash,
            warning: c.warning,
            total: c.total
          }));

    const keys = ['interclash', 'extraclash', 'roomClash'] as const;
    const colorMap: Record<(typeof keys)[number], string> = {
      interclash: '#dc2626',
      extraclash: '#ea580c',
      roomClash: '#7c3aed'
    };
    const labelMap: Record<(typeof keys)[number], string> = {
      interclash: 'Teacher Double-Booked',
      extraclash: 'Class Overlap',
      roomClash: 'Room Clash'
    };

    const textMuted = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? '#1e293b' : '#e2e8f0';

    const maxTotal = Math.max(1, d3.max(rawRows, r => r.total) || 1);

    if (barGroupMode === 'DAY') {
      const x = d3
        .scaleBand<string>()
        .domain(rawRows.map(r => r.key))
        .range([0, innerW])
        .padding(0.32);

      const y = d3.scaleLinear().domain([0, maxTotal]).nice().range([innerH, 0]);

      g.append('g')
        .call(d3.axisLeft(y).ticks(4).tickSize(-innerW).tickFormat(d => `${d}`))
        .call(axis => axis.select('.domain').remove())
        .call(axis => axis.selectAll('.tick line').attr('stroke', gridColor).attr('stroke-dasharray', '3,3'))
        .call(axis =>
          axis
            .selectAll('.tick text')
            .attr('fill', textMuted)
            .attr('font-size', '11px')
            .attr('font-family', 'JetBrains Mono, monospace')
        );

      g.append('g')
        .attr('transform', `translate(0,${innerH})`)
        .call(d3.axisBottom(x))
        .call(axis => axis.select('.domain').attr('stroke', gridColor))
        .call(axis => axis.selectAll('.tick line').remove())
        .call(axis => axis.selectAll('.tick text').attr('fill', textMuted).attr('font-size', '11px').attr('font-weight', '600'));

      const stacked = d3.stack<(typeof rawRows)[number]>().keys(keys as unknown as string[])(rawRows);

      g.selectAll('g.layer')
        .data(stacked)
        .enter()
        .append('g')
        .attr('class', 'layer')
        .attr('fill', d => colorMap[d.key as (typeof keys)[number]])
        .selectAll('rect')
        .data(d => d.map(seg => ({ ...seg, seriesKey: d.key as (typeof keys)[number] })))
        .enter()
        .append('rect')
        .attr('x', d => x(d.data.key) ?? 0)
        .attr('y', d => y(d[1]))
        .attr('height', d => Math.max(0, y(d[0]) - y(d[1])))
        .attr('width', x.bandwidth())
        .attr('rx', 3)
        .style('cursor', 'pointer')
        .on('mouseenter', (event, d) => {
          const wrapRect = stackedWrapRef.current?.getBoundingClientRect();
          setTooltip({
            visible: true,
            x: wrapRect ? Math.min(event.clientX - wrapRect.left + 12, width - 220) : 20,
            y: wrapRect ? Math.max(8, event.clientY - wrapRect.top - 12) : 20,
            title: `${d.data.key} · ${labelMap[d.seriesKey]}`,
            lines: [
              `Teacher Double-Booked: ${d.data.interclash} · Class Overlap: ${d.data.extraclash}`,
              `Room Clash: ${d.data.roomClash}`
            ]
          });
        })
        .on('mouseleave', () => setTooltip(prev => ({ ...prev, visible: false })));
    } else {
      // Horizontal stacked bars by class
      const y = d3
        .scaleBand<string>()
        .domain(rawRows.map(r => r.key))
        .range([0, innerH])
        .padding(0.28);

      const x = d3.scaleLinear().domain([0, maxTotal]).nice().range([0, innerW]);

      g.append('g')
        .attr('transform', `translate(0,${innerH})`)
        .call(d3.axisBottom(x).ticks(4).tickSize(-innerH))
        .call(axis => axis.select('.domain').remove())
        .call(axis => axis.selectAll('.tick line').attr('stroke', gridColor).attr('stroke-dasharray', '3,3'))
        .call(axis =>
          axis
            .selectAll('.tick text')
            .attr('fill', textMuted)
            .attr('font-size', '11px')
            .attr('font-family', 'JetBrains Mono, monospace')
        );

      g.append('g')
        .call(d3.axisLeft(y))
        .call(axis => axis.select('.domain').attr('stroke', gridColor))
        .call(axis => axis.selectAll('.tick line').remove())
        .call(axis => axis.selectAll('.tick text').attr('fill', textMuted).attr('font-size', '11px').attr('font-weight', '600'));

      const stacked = d3.stack<(typeof rawRows)[number]>().keys(keys as unknown as string[])(rawRows);

      g.selectAll('g.layer')
        .data(stacked)
        .enter()
        .append('g')
        .attr('class', 'layer')
        .attr('fill', d => colorMap[d.key as (typeof keys)[number]])
        .selectAll('rect')
        .data(d => d.map(seg => ({ ...seg, seriesKey: d.key as (typeof keys)[number] })))
        .enter()
        .append('rect')
        .attr('y', d => y(d.data.key) ?? 0)
        .attr('x', d => x(d[0]))
        .attr('width', d => Math.max(0, x(d[1]) - x(d[0])))
        .attr('height', y.bandwidth())
        .attr('rx', 3)
        .style('cursor', 'pointer')
        .on('click', (_e, d) => {
          setSelectedClassFilter(prev => (prev === d.data.id ? '' : d.data.id));
        })
        .on('mouseenter', (event, d) => {
          const wrapRect = stackedWrapRef.current?.getBoundingClientRect();
          setTooltip({
            visible: true,
            x: wrapRect ? Math.min(event.clientX - wrapRect.left + 12, width - 220) : 20,
            y: wrapRect ? Math.max(8, event.clientY - wrapRect.top - 12) : 20,
            title: `Class ${d.data.key}`,
            lines: [
              `Teacher Double-Booked: ${d.data.interclash} · Class Overlap: ${d.data.extraclash}`,
              `Room Clash: ${d.data.roomClash}`,
              'Click bar to filter details by this class'
            ]
          });
        })
        .on('mouseleave', () => setTooltip(prev => ({ ...prev, visible: false })));
    }
  }, [analytics, barGroupMode, chartWidths.stacked, isDark]);

  // --- D3 CHART 3: PERIOD CONTENTION CURVE & CLASH SPIKES (P1–P8) ---
  useEffect(() => {
    const svgEl = contentionSvgRef.current;
    if (!svgEl) return;

    const width = chartWidths.contention;
    const height = 270;
    const margin = { top: 20, right: 44, bottom: 38, left: 46 };
    const innerW = Math.max(180, width - margin.left - margin.right);
    const innerH = Math.max(140, height - margin.top - margin.bottom);

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`).attr('width', width).attr('height', height);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);
    const data = analytics.byPeriod;

    const x = d3
      .scaleBand<string>()
      .domain(data.map(d => d.periodLabel))
      .range([0, innerW])
      .padding(0.28);

    const maxClasses = Math.max(4, d3.max(data, d => d.avgActiveClasses) || 4);
    const maxClashes = Math.max(1, d3.max(data, d => d.totalIssues) || 1);

    const yLeft = d3.scaleLinear().domain([0, maxClasses]).nice().range([innerH, 0]);
    const yRight = d3.scaleLinear().domain([0, maxClashes]).nice().range([innerH, 0]);

    const textMuted = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? '#1e293b' : '#e2e8f0';
    const lineStroke = isDark ? '#38bdf8' : '#0284c7';
    const areaFill = isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(2, 132, 199, 0.10)';

    g.append('g')
      .call(d3.axisLeft(yLeft).ticks(4).tickSize(-innerW))
      .call(axis => axis.select('.domain').remove())
      .call(axis => axis.selectAll('.tick line').attr('stroke', gridColor).attr('stroke-dasharray', '3,3'))
      .call(axis =>
        axis
          .selectAll('.tick text')
          .attr('fill', textMuted)
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    g.append('g')
      .attr('transform', `translate(${innerW},0)`)
      .call(d3.axisRight(yRight).ticks(4))
      .call(axis => axis.select('.domain').remove())
      .call(axis => axis.selectAll('.tick line').remove())
      .call(axis =>
        axis
          .selectAll('.tick text')
          .attr('fill', analytics.totalCritical > 0 ? '#dc2626' : '#d97706')
          .attr('font-size', '11px')
          .attr('font-family', 'JetBrains Mono, monospace')
      );

    g.append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(d3.axisBottom(x))
      .call(axis => axis.select('.domain').attr('stroke', gridColor))
      .call(axis => axis.selectAll('.tick line').remove())
      .call(axis => axis.selectAll('.tick text').attr('fill', textMuted).attr('font-size', '11px').attr('font-weight', '600'));

    // Conflict spike bars on right axis
    g.selectAll('rect.clash-spike')
      .data(data)
      .enter()
      .append('rect')
      .attr('class', 'clash-spike')
      .attr('x', d => (x(d.periodLabel) ?? 0) + x.bandwidth() * 0.2)
      .attr('width', x.bandwidth() * 0.6)
      .attr('y', d => yRight(d.totalIssues))
      .attr('height', d => Math.max(0, innerH - yRight(d.totalIssues)))
      .attr('rx', 4)
      .attr('fill', d => (d.totalCritical > 0 ? 'rgba(220, 38, 38, 0.72)' : 'rgba(217, 119, 6, 0.65)'));

    // Avg active classes area + line
    const centerX = (d: (typeof data)[number]) => (x(d.periodLabel) ?? 0) + x.bandwidth() / 2;

    const areaGen = d3
      .area<(typeof data)[number]>()
      .x(centerX)
      .y0(innerH)
      .y1(d => yLeft(d.avgActiveClasses))
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<(typeof data)[number]>()
      .x(centerX)
      .y(d => yLeft(d.avgActiveClasses))
      .curve(d3.curveMonotoneX);

    g.append('path').datum(data).attr('fill', areaFill).attr('d', areaGen);
    g.append('path')
      .datum(data)
      .attr('fill', 'none')
      .attr('stroke', lineStroke)
      .attr('stroke-width', 2.2)
      .attr('d', lineGen);

    g.selectAll('circle.load-pt')
      .data(data)
      .enter()
      .append('circle')
      .attr('class', 'load-pt')
      .attr('cx', centerX)
      .attr('cy', d => yLeft(d.avgActiveClasses))
      .attr('r', 4)
      .attr('fill', isDark ? '#0f172a' : '#ffffff')
      .attr('stroke', lineStroke)
      .attr('stroke-width', 2)
      .style('cursor', 'pointer')
      .on('mouseenter', (event, d) => {
        const wrapRect = contentionWrapRef.current?.getBoundingClientRect();
        setTooltip({
          visible: true,
          x: wrapRect ? Math.min(event.clientX - wrapRect.left + 12, width - 230) : 20,
          y: wrapRect ? Math.max(8, event.clientY - wrapRect.top - 12) : 20,
          title: `${d.periodLabel} (${d.periodTime})`,
          lines: [
            `Avg Active Classes: ${d.avgActiveClasses} (Peak: ${d.maxActiveClasses})`,
            `Avg Distinct Teachers: ${d.avgDistinctTeachers}`,
            `Clashes: ${d.totalCritical}`
          ]
        });
      })
      .on('mouseleave', () => setTooltip(prev => ({ ...prev, visible: false })));
  }, [analytics, chartWidths.contention, isDark]);

  const toConflictForAI = (item: SlotConflictItem): Conflict => ({
    id: item.id,
    type: item.severity,
    category: item.category,
    message: item.message,
    teacherId: item.teacherId,
    classId: item.classId || item.classIds?.[0],
    day: item.day,
    period: item.period
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* HEADER BAR */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200/70 dark:border-slate-800/70">
        <div>
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight text-balance">
            Conflict Analysis
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 flex flex-wrap items-center gap-x-2">
            <span>See exactly which teacher, class, subject, or room clashes — and how to fix it</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-700 dark:text-slate-300">
              {!analytics.hasGrid
                ? 'No Timetable Yet'
                : liveTarget === 'DRAFT' && draftGrid
                ? 'Checking Draft Timetable'
                : 'Checking Published Timetable'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hasDraft && draftGrid && (
            <div className="studio-segmented inline-flex items-center p-1">
              <button
                type="button"
                onClick={() => setLiveTarget('PUBLISHED')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  liveTarget === 'PUBLISHED'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Published
              </button>
              <button
                type="button"
                onClick={() => setLiveTarget('DRAFT')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  liveTarget === 'DRAFT'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                Draft
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 4-COLUMN KPI STRIP */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="studio-bento rounded-3xl p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Real Clashes</div>
          <div className="mt-2.5 flex items-baseline justify-between">
            <span
              className={`text-3xl font-extrabold font-mono-num ${
                analytics.totalCritical > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {analytics.totalCritical}
            </span>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {analytics.totalCritical === 0 ? 'All Clear' : `${analytics.affectedSlotsCount} period(s)`}
            </span>
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            {analytics.totalInterclashes} Teacher · {analytics.totalExtraclashes} Overlap · {analytics.totalRoomClashes} Room
          </div>
        </div>

        <div className="studio-bento rounded-3xl p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Busiest Timeslot</div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-extrabold text-slate-900 dark:text-white font-mono-num truncate">
              {analytics.peakContentionSlot ? analytics.peakContentionSlot.label : '—'}
            </span>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono-num shrink-0">
              {analytics.peakContentionSlot ? `${analytics.peakContentionSlot.activeLessons} classes` : 'No grid'}
            </span>
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            {analytics.totalActiveLessons} lessons checked
          </div>
        </div>

        <div className="studio-bento rounded-3xl p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Most Affected Class</div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-extrabold text-slate-900 dark:text-white truncate">
              {analytics.mostAffectedClass ? analytics.mostAffectedClass.className : 'None'}
            </span>
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 font-mono-num shrink-0">
              {analytics.mostAffectedClass
                ? `${analytics.mostAffectedClass.critical} clash(es)`
                : '0 clashes'}
            </span>
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            Checked across {analytics.totalClasses} classes
          </div>
        </div>

        <div className="studio-bento rounded-3xl p-5">
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">Clash Protection</div>
          <div className="mt-2.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono-num">
              5 Guards On
            </span>
            <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck size={17} />
            </div>
          </div>
          <div className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
            {teachers.length === 0
              ? 'No teachers registered yet · Class layout check only'
              : 'Checks teacher, class, subject & room overlaps'}
          </div>
        </div>
      </div>

      {/* EMPTY STATE IF NO LIVE TIMETABLE EXISTS YET */}
      {!analytics.hasGrid ? (
        <div className="studio-bento rounded-3xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-100/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 flex items-center justify-center mx-auto">
            <AlertTriangle size={22} />
          </div>
          <h3 className="text-lg font-bold text-slate-900 dark:text-white text-balance">
            No Generated Timetable Found
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
            Generate a schedule in Master Schedule to check for double-booked teachers, overlapping classes, and room clashes.
          </p>
        </div>
      ) : (
        <>
          {/* CATEGORY FILTER BAR + SEARCH */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="studio-segmented flex flex-wrap items-center gap-1 p-1">
              {(
                [
                  { id: 'ALL', label: `All Clashes (${analytics.totalCritical})` },
                  { id: 'INTER_CLASH', label: `Teacher Double-Booked (${analytics.totalInterclashes})` },
                  { id: 'EXTRA_CLASH', label: `Class Overlaps (${analytics.totalExtraclashes})` },
                  { id: 'ROOM_CLASH', label: `Room Clashes (${analytics.totalRoomClashes})` }
                ] as { id: ConflictFilterKind; label: string }[]
              ).map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterKind(tab.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 font-mono-num cursor-pointer ${
                    filterKind === tab.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-64 sm:flex-initial">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search teacher, class, subject..."
                  className="w-full pl-8 pr-8 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              {selectedSlot && (
                <button
                  type="button"
                  onClick={() => setSelectedSlot(null)}
                  className="studio-btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  <span>Slot: {DAYS[selectedSlot.day]} {bellPeriods[selectedSlot.period]?.label}</span>
                  <X size={13} />
                </button>
              )}
              {selectedClassFilter && (
                <button
                  type="button"
                  onClick={() => setSelectedClassFilter('')}
                  className="studio-btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                >
                  <span>Class: {classes.find(c => c.id === selectedClassFilter)?.name || selectedClassFilter}</span>
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* PLAIN-ENGLISH CLASH INSPECTOR */}
          <div ref={inspectorRef} className="studio-bento rounded-3xl p-4 sm:p-6 scroll-mt-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-slate-800/70">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  {selectedSlot
                    ? `${DAYS[selectedSlot.day]} · ${bellPeriods[selectedSlot.period]?.label} (${bellPeriods[selectedSlot.period]?.time})`
                    : 'Clash Details — Who, Where & How to Fix'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                  Showing {filteredItems.length} clash{filteredItems.length === 1 ? '' : 'es'}
                </p>
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="py-12 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 size={24} />
                </div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {searchQuery.trim()
                    ? `No matches found for "${searchQuery.trim()}"`
                    : selectedSlot
                      ? `No clashes in ${DAYS[selectedSlot.day]} ${bellPeriods[selectedSlot.period]?.label}`
                      : 'Zero clashes found in this view'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {searchQuery.trim()
                    ? 'Try clearing your search or switching category tabs.'
                    : 'No teacher, class, subject, or room overlaps were detected.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4 pt-4">
                {filteredItems.map(item => {
                  const aiConflict = toConflictForAI(item);
                  const isCritical = item.severity === 'CRITICAL';
                  const badgeStyle =
                    item.category === 'INTER_CLASH'
                      ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-200 dark:border-rose-500/30'
                      : item.category === 'EXTRA_CLASH'
                        ? 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-500/15 dark:text-orange-200 dark:border-orange-500/30'
                        : item.category === 'ROOM_CLASH'
                          ? 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-500/15 dark:text-violet-200 dark:border-violet-500/30'
                          : 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-200 dark:border-amber-500/30';
                  const cardBorder =
                    item.category === 'INTER_CLASH'
                      ? 'border-rose-200/80 dark:border-rose-900/60'
                      : item.category === 'EXTRA_CLASH'
                        ? 'border-orange-200/80 dark:border-orange-900/60'
                        : item.category === 'ROOM_CLASH'
                          ? 'border-violet-200/80 dark:border-violet-900/60'
                          : 'border-amber-200/70 dark:border-amber-900/50';
                  const fallbackClassId = item.classId || item.classIds?.[0];

                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl border bg-slate-50/70 dark:bg-slate-900/70 p-4 sm:p-5 space-y-4 ${cardBorder}`}
                    >
                      {/* Top row: Clash Type + Exact When + AI Suggest Fix */}
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="space-y-2 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${badgeStyle}`}>
                              {isCritical ? <AlertTriangle size={12} /> : <Lightbulb size={12} />}
                              {item.kindLabel}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200 font-mono-num">
                              <Calendar size={13} className="text-slate-400" />
                              {item.dayLabel}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200 font-mono-num">
                              <Clock size={13} className="text-slate-400" />
                              {item.periodLabel}
                              {item.periodTime ? ` (${item.periodTime})` : ''}
                            </span>
                          </div>

                          <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                            {item.plainSummary}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {item.occurrences.length === 0 && fallbackClassId && (
                            <button
                              type="button"
                              onClick={() => onJumpToClassInSchedule(fallbackClassId, liveTarget === 'DRAFT')}
                              className="studio-btn-ghost px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer"
                            >
                              <span>Open {classes.find(c => c.id === fallbackClassId)?.name || fallbackClassId}</span>
                              <ArrowRight size={13} />
                            </button>
                          )}
                          {onRequestConflictFix && (
                            <button
                              type="button"
                              onClick={() => onRequestConflictFix(aiConflict)}
                              disabled={loadingFixId === item.id}
                              className="studio-btn-ghost px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              {loadingFixId === item.id ? (
                                <Loader2 size={13} className="animate-spin" />
                              ) : (
                                <Sparkles size={13} className="text-blue-600 dark:text-blue-400" />
                              )}
                              <span>Suggest Fix</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Quick Who / Where Facts Row */}
                      <div className="flex flex-wrap gap-2 text-xs">
                        {item.teacherNames.length > 0 && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            <User size={13} className="text-blue-600 dark:text-blue-400 shrink-0" />
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">Teacher:</span>
                            <span className="font-bold text-slate-900 dark:text-white">{item.teacherNames.join(', ')}</span>
                          </div>
                        )}
                        {item.classNames.length > 0 && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            <Users size={13} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">
                              {item.classNames.length === 1 ? 'Class:' : 'Classes:'}
                            </span>
                            <span className="font-bold text-slate-900 dark:text-white">{item.classNames.join(', ')}</span>
                          </div>
                        )}
                        {item.subjectNames.length > 0 && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            <BookOpen size={13} className="text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">
                              {item.subjectNames.length === 1 ? 'Subject:' : 'Subjects:'}
                            </span>
                            <span className="font-bold text-slate-900 dark:text-white">{item.subjectNames.join(', ')}</span>
                          </div>
                        )}
                        {item.roomNames.length > 0 && (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                            <DoorOpen size={13} className="text-violet-600 dark:text-violet-400 shrink-0" />
                            <span className="text-slate-500 dark:text-slate-400 font-semibold">Room:</span>
                            <span className="font-bold text-slate-900 dark:text-white">{item.roomNames.join(', ')}</span>
                          </div>
                        )}
                      </div>

                      {/* Side-by-side Breakdown of Every Conflicting Booking */}
                      {item.occurrences.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {item.occurrences.map((occ, idx) => (
                            <div
                              key={`${item.id}-occ-${idx}`}
                              className="rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/90 dark:border-slate-700 p-3 flex flex-col justify-between gap-2.5"
                            >
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                                    {occ.className}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {occ.isJamb && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold uppercase bg-indigo-600 text-white">
                                        JAMB
                                      </span>
                                    )}
                                    {occ.isDouble && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-blue-600 text-white">
                                        2X
                                      </span>
                                    )}
                                    {occ.isManual && (
                                      <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                        Locked
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                                  {occ.subjectName}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2 gap-y-0.5">
                                  {occ.teacherName && <span>{occ.teacherName}</span>}
                                  {occ.roomName && <span>· {occ.roomName}</span>}
                                </div>
                              </div>

                              {occ.classId && (
                                <button
                                  type="button"
                                  onClick={() => onJumpToClassInSchedule(occ.classId!, liveTarget === 'DRAFT')}
                                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 dark:bg-slate-700/70 dark:hover:bg-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                                >
                                  <span>Open {occ.className.split(' (')[0]}</span>
                                  <ArrowRight size={12} />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Helpful Action Tip + Free Periods for Double-Booked Teachers */}
                      <div className="rounded-xl bg-white/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70 px-3.5 py-2.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <div className="flex items-start gap-2">
                          <Lightbulb size={14} className="text-amber-500 shrink-0 mt-0.5" />
                          <span>
                            <strong className="text-slate-800 dark:text-slate-100">How to fix: </strong>
                            {item.howToFix}
                          </span>
                        </div>
                        {item.freePeriodsSameDay.length > 0 && item.teacherNames[0] && (
                          <div className="flex flex-wrap items-center gap-1.5 pl-5 pt-0.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {item.teacherNames[0]} is free on {item.dayLabel}:
                            </span>
                            {item.freePeriodsSameDay.map(fp => (
                              <span
                                key={fp}
                                className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-mono-num text-[11px] font-bold"
                              >
                                {fp}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {conflictFixes[item.id] && (
                        <div className="rounded-xl bg-blue-50/90 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/60 p-3.5 text-xs text-slate-800 dark:text-blue-100">
                          <span className="font-bold text-blue-700 dark:text-blue-300">AI Suggested Fix: </span>
                          {conflictFixes[item.id]}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* WEEKLY TIMESLOT CLASH MAP */}
          <div className="studio-bento rounded-3xl p-4 sm:p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-5">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Weekly Timeslot Clash Map
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Hover any box to preview who clashes. Click a box to filter the details above.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-red-600 inline-block" /> Teacher Double-Booked
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-orange-600 inline-block" /> Class Overlap
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-violet-600 inline-block" /> Room Clash
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded-sm bg-slate-200 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 inline-block" /> Clean
                </span>
              </div>
            </div>

            <div ref={heatmapWrapRef} className="relative w-full overflow-x-auto">
              <svg ref={heatmapSvgRef} className="block w-full" />
              {tooltip.visible && (
                <div
                  className="studio-popover pointer-events-none absolute z-30 w-64 sm:w-80 max-w-[calc(100%-1rem)] rounded-2xl p-3.5 text-xs"
                  style={{ left: Math.max(8, tooltip.x), top: tooltip.y }}
                >
                  <div className="font-bold text-slate-900 dark:text-white mb-1">{tooltip.title}</div>
                  <div className="space-y-1 text-slate-600 dark:text-slate-300">
                    {tooltip.lines.map((line, i) => (
                      <div key={i} className="leading-snug">{line}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* SECONDARY CHARTS: BREAKDOWN + BUSIEST PERIODS */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Stacked Bar Chart */}
            <div className="studio-bento rounded-3xl p-4 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-5">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Clashes by Day or Class
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {barGroupMode === 'DAY'
                      ? 'Clashes grouped by weekday'
                      : 'Most affected classes (click a bar to filter)'}
                  </p>
                </div>
                <div className="studio-segmented inline-flex items-center p-1">
                  <button
                    type="button"
                    onClick={() => setBarGroupMode('DAY')}
                    className={`px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      barGroupMode === 'DAY'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    By Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setBarGroupMode('CLASS')}
                    className={`px-3 py-1 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                      barGroupMode === 'CLASS'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    By Class
                  </button>
                </div>
              </div>
              <div ref={stackedWrapRef} className="relative w-full">
                <svg ref={stackedSvgRef} className="block w-full" />
              </div>
            </div>

            {/* Period Load Chart */}
            <div className="studio-bento rounded-3xl p-4 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-5">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Busiest Periods (P1–P8)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Average classes running at once (line) vs. clashes (bars)
                  </p>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono-num shrink-0">
                  Left: Classes · Right: Clashes
                </div>
              </div>
              <div ref={contentionWrapRef} className="relative w-full">
                <svg ref={contentionSvgRef} className="block w-full" />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
