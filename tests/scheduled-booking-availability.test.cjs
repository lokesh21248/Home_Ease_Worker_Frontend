const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const readRel = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Worker API exposes per-date availability endpoints and propagates schedule errors cleanly', () => {
  const endpoints = readRel('src/api/endpoints.ts');
  assert.match(endpoints, /AVAILABILITY_DATES:\s*'\/workers\/availability\/dates'/);
  assert.match(endpoints, /AVAILABILITY_DATE_DETAIL:/);

  const api = readRel('src/api/workerApiService.ts');
  assert.match(api, /getDateAvailability\(/);
  assert.match(api, /saveDateAvailability\(/);
  // getTodaySchedule & getUpcomingSchedule must not silently swallow API failures into empty arrays
  const todayBlock = api.slice(api.indexOf('public getTodaySchedule('));
  assert.doesNotMatch(todayBlock, /catch\s*\(error:\s*any\)\s*\{\s*return\s*\[/);
  assert.match(todayBlock, /5\.5\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);
});

test('AppContext wires per-date availability state and AvailabilitySetupScreen checks save result', () => {
  const ctx = readRel('src/state/AppContext.tsx');
  assert.match(ctx, /dateAvailability/);
  assert.match(ctx, /saveDateAvailability/);
  assert.match(ctx, /workerApiService\.getDateAvailability/);
  assert.match(ctx, /workerApiService\.saveDateAvailability/);

  const setup = readRel('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.match(setup, /const savedSchedule = await saveWeeklySchedule\(schedulePayload\);/);
  assert.match(setup, /if\s*\(!savedSchedule\)/);
  assert.match(setup, /5\.5\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);

  const cal = readRel('src/components/SlotCalendar.tsx');
  assert.match(cal, /5\.5\s*\*\s*60\s*\*\s*60\s*\*\s*1000/);

  const slots = readRel('src/screens/slots/SlotsScreen.tsx');
  assert.match(slots, /Select All Slots/);
  assert.match(slots, /Clear Selection/);
  assert.match(slots, /Save Schedule/);
  assert.match(slots, /saveDateAvailability\(/);
  assert.match(slots, /scheduledDateKey\(slot\.scheduledAt\)/);
});

test('SlotsScreen is registered as a root Stack route (/slots) rather than a hidden href:null tab', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'app/slots.tsx')), 'app/slots.tsx must exist');
  assert.ok(!fs.existsSync(path.join(ROOT, 'app/(tabs)/slots.tsx')), 'hidden app/(tabs)/slots.tsx must be removed');
  assert.match(readRel('app/_layout.tsx'), /<Stack\.Screen name="slots"/);
  assert.doesNotMatch(readRel('app/(tabs)/_layout.tsx'), /name="slots"/);
  const nav = readRel('src/navigation/useAppNavigation.ts');
  assert.match(nav, /router\.push\('\/slots'\)/);
  assert.doesNotMatch(nav, /\/\(tabs\)\/slots/);
});
