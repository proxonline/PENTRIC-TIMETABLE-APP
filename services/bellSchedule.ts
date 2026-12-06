import { AppSettings } from '../types';

export interface BellPeriodSlot {
  index: number;
  label: string;
  time: string;
  startTime12h: string;
  endTime12h: string;
  startHour24: number;
  startMinute: number;
  endHour24: number;
  endMinute: number;
}

export interface BellGridColumn {
  type: 'PERIOD' | 'BREAK';
  label: string;
  time: string;
  index?: number;
}

export interface BellSchedule {
  periods: BellPeriodSlot[];
  shortBreak: { label: string; duration: number; time: string };
  lunchBreak: { label: string; duration: number; time: string };
  columns: BellGridColumn[];
  periodHeaders: string[];
}

export function parseStartTimeMinutes(hhmm?: string): number {
  if (typeof hhmm === 'string') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (m) {
      const h = parseInt(m[1], 10);
      const min = parseInt(m[2], 10);
      if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
        return h * 60 + min;
      }
    }
  }
  return 8 * 60 + 5; // Default 08:05
}

export function formatClock12h(totalMins: number): string {
  const normalized = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')}`;
}

export function formatClock24h(totalMins: number): string {
  const normalized = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function buildBellSchedule(settings?: Partial<AppSettings> | null): BellSchedule {
  const startMins = parseStartTimeMinutes(settings?.schoolStartTime);
  const periodDuration = clampInt(settings?.periodDuration, 40, 20, 90);
  const breakShort = clampInt(settings?.breakDurationShort, 15, 5, 45);
  const breakLong = clampInt(settings?.breakDurationLong, 30, 10, 90);

  let cursor = startMins;
  const periods: BellPeriodSlot[] = [];

  let shortBreakTime = '';
  let lunchBreakTime = '';

  for (let i = 0; i < 8; i++) {
    if (i === 4) {
      const bStart = cursor;
      const bEnd = cursor + breakShort;
      shortBreakTime = `${formatClock12h(bStart)} – ${formatClock12h(bEnd)}`;
      cursor = bEnd;
    } else if (i === 7) {
      const lStart = cursor;
      const lEnd = cursor + breakLong;
      lunchBreakTime = `${formatClock12h(lStart)} – ${formatClock12h(lEnd)}`;
      cursor = lEnd;
    }

    const pStart = cursor;
    const pEnd = cursor + periodDuration;
    const normalizedStart = ((pStart % 1440) + 1440) % 1440;
    const normalizedEnd = ((pEnd % 1440) + 1440) % 1440;
    const startTime12h = formatClock12h(pStart);
    const endTime12h = formatClock12h(pEnd);

    periods.push({
      index: i,
      label: `P${i + 1}`,
      time: `${startTime12h} – ${endTime12h}`,
      startTime12h,
      endTime12h,
      startHour24: Math.floor(normalizedStart / 60),
      startMinute: normalizedStart % 60,
      endHour24: Math.floor(normalizedEnd / 60),
      endMinute: normalizedEnd % 60,
    });
    cursor = pEnd;
  }

  const columns: BellGridColumn[] = [
    { type: 'PERIOD', index: 0, label: 'P1', time: periods[0].time },
    { type: 'PERIOD', index: 1, label: 'P2', time: periods[1].time },
    { type: 'PERIOD', index: 2, label: 'P3', time: periods[2].time },
    { type: 'PERIOD', index: 3, label: 'P4', time: periods[3].time },
    { type: 'BREAK', label: 'SHORT BREAK', time: shortBreakTime },
    { type: 'PERIOD', index: 4, label: 'P5', time: periods[4].time },
    { type: 'PERIOD', index: 5, label: 'P6', time: periods[5].time },
    { type: 'PERIOD', index: 6, label: 'P7', time: periods[6].time },
    { type: 'BREAK', label: 'LUNCH BREAK', time: lunchBreakTime },
    { type: 'PERIOD', index: 7, label: 'P8', time: periods[7].time },
  ];

  const periodHeaders = periods.map(p => `${p.label} (${p.time.replace(' – ', '-')})`);

  return {
    periods,
    shortBreak: { label: 'SHORT BREAK', duration: breakShort, time: shortBreakTime },
    lunchBreak: { label: 'LUNCH BREAK', duration: breakLong, time: lunchBreakTime },
    columns,
    periodHeaders,
  };
}
