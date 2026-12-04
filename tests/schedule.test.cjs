const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  });
  module._compile(output.outputText, filename);
};

const { istDateKey, addDaysToKey, scheduledDateKey, formatIstTime, formatClock, summarizeWorkingHours } = require('../src/utils/schedule.ts');

const day = (n, startTime, endTime, isAvailable = true) => ({ dayOfWeek: n, isAvailable, startTime, endTime });

test('India calendar day: a late-evening UTC instant is already the next day in IST', () => {
  // 20:30 UTC on 2 Dec is 02:00 IST on 3 Dec
  assert.equal(istDateKey('2026-12-02T20:30:00Z'), '2026-12-03');
  // 18:29 UTC is 23:59 IST, still the same day; 18:30 UTC is midnight IST
  assert.equal(istDateKey('2026-12-02T18:29:59Z'), '2026-12-02');
  assert.equal(istDateKey('2026-12-02T18:30:00Z'), '2026-12-03');
  assert.equal(istDateKey(Date.UTC(2026, 11, 31, 19, 0, 0)), '2027-01-01');
  assert.equal(istDateKey('not a date'), '');
});

test('"today" computed the old way (UTC date) is wrong in the IST small hours; the IST key is right', () => {
  // 01:00 IST on 3 Dec == 19:30 UTC on 2 Dec
  const instant = new Date('2026-12-02T19:30:00Z');
  assert.equal(instant.toISOString().split('T')[0], '2026-12-02'); // what the screen used to compute
  assert.equal(istDateKey(instant), '2026-12-03'); // what the partner's calendar says
});

test('calendar arithmetic on date keys crosses month and year ends', () => {
  assert.equal(addDaysToKey('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysToKey('2026-03-01', -1), '2026-02-28');
  assert.equal(addDaysToKey('garbage', 1), '');
});

test('a booking time with a zone is converted to IST; a zone-less one is already IST wall-clock', () => {
  assert.equal(scheduledDateKey('2026-12-02T20:30:00Z'), '2026-12-03');
  assert.equal(scheduledDateKey('2026-12-03T02:00:00+05:30'), '2026-12-03');
  assert.equal(scheduledDateKey('2026-12-03T02:00:00'), '2026-12-03');
  assert.equal(scheduledDateKey(''), '');
  assert.equal(formatIstTime('2026-12-02T20:30:00Z'), '2:00 AM');
  assert.equal(formatIstTime('2026-12-03T14:05:00'), '2:05 PM');
  assert.equal(formatIstTime('2026-12-03T00:10:00+05:30'), '12:10 AM');
  assert.equal(formatIstTime(null), '');
});

test('clock formatting', () => {
  assert.equal(formatClock('08:00'), '8:00 AM');
  assert.equal(formatClock('20:00:00'), '8:00 PM');
  assert.equal(formatClock('12:00'), '12:00 PM');
  assert.equal(formatClock('00:30'), '12:30 AM');
  assert.equal(formatClock('25:00'), '');
  assert.equal(formatClock(undefined), '');
});

test('working-hours summary reflects the configured days and times, never invented ones', () => {
  const monToSat = [1, 2, 3, 4, 5, 6].map((n) => day(n, '08:00', '20:00')).concat(day(7, '08:00', '20:00', false));
  assert.equal(summarizeWorkingHours(monToSat), 'Mon–Sat • 8:00 AM – 8:00 PM');

  const split = [day(1, '09:00', '18:00'), day(2, '09:00', '18:00'), day(3, '09:00', '18:00'), day(6, '10:00', '14:00')];
  assert.equal(summarizeWorkingHours(split), 'Mon–Wed • 9:00 AM – 6:00 PM; Sat • 10:00 AM – 2:00 PM');

  // the same hours with a gap in the week are two groups, not one range
  assert.equal(summarizeWorkingHours([day(1, '09:00', '17:00'), day(3, '09:00', '17:00')]), 'Mon • 9:00 AM – 5:00 PM; Wed • 9:00 AM – 5:00 PM');

  // nothing configured / nothing available / not an array -> null (the screen says "No working hours set")
  assert.equal(summarizeWorkingHours([]), null);
  assert.equal(summarizeWorkingHours([day(1, '09:00', '17:00', false)]), null);
  assert.equal(summarizeWorkingHours(undefined), null);
});
