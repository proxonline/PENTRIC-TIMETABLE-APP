import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBellSchedule, formatClock12h, formatClock24h, parseStartTimeMinutes } from './bellSchedule';

test('parseStartTimeMinutes parses valid HH:mm and falls back safely', () => {
  assert.equal(parseStartTimeMinutes('08:05'), 485);
  assert.equal(parseStartTimeMinutes('07:30'), 450);
  assert.equal(parseStartTimeMinutes('invalid'), 485);
});

test('formatClock12h and formatClock24h format boundary times accurately', () => {
  assert.equal(formatClock12h(8 * 60 + 5), '8:05');
  assert.equal(formatClock12h(12 * 60), '12:00');
  assert.equal(formatClock12h(13 * 60 + 15), '1:15');
  assert.equal(formatClock24h(13 * 60 + 15), '13:15');
});

test('buildBellSchedule reflects custom school start, period duration, and breaks', () => {
  const schedule = buildBellSchedule({
    schoolStartTime: '08:00',
    periodDuration: 45,
    breakDurationShort: 20,
    breakDurationLong: 35,
  });

  assert.equal(schedule.periods.length, 8);
  assert.equal(schedule.columns.length, 10);
  assert.equal(schedule.periods[0].time, '8:00 – 8:45');
  assert.equal(schedule.periods[3].time, '10:15 – 11:00');
  assert.equal(schedule.shortBreak.time, '11:00 – 11:20');
  assert.equal(schedule.periods[4].time, '11:20 – 12:05');
  assert.equal(schedule.periods[6].time, '12:50 – 1:35');
  assert.equal(schedule.lunchBreak.label, 'LONG BREAK');
  assert.equal(schedule.lunchBreak.time, '1:35 – 2:10');
  assert.equal(schedule.columns[8].label, 'LONG BREAK');
  assert.equal(schedule.periods[7].time, '2:10 – 2:55');
  assert.equal(schedule.periodHeaders[0], 'P1 (8:00-8:45)');
});
