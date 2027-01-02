const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('workerApiService does not swallow schedule fetch errors and exposes V37 date availability endpoints', () => {
  const api = read('src/api/workerApiService.ts');
  const endpoints = read('src/api/endpoints.ts');
  assert.match(endpoints, /AVAILABILITY_DATES:\s*'\/workers\/availability\/dates'/);
  assert.match(endpoints, /AVAILABILITY_DATE_DETAIL:/);
  assert.match(api, /getDateAvailability\(/);
  assert.match(api, /saveDateAvailability\(/);

  // getTodaySchedule & getUpcomingSchedule must NOT catch and return empty mock data
  const todayBlock = api.slice(api.indexOf('public getTodaySchedule()'), api.indexOf('public getUpcomingSchedule()'));
  assert.doesNotMatch(todayBlock, /catch\s*\(/, 'getTodaySchedule must throw on API failure');
  const upcomingBlock = api.slice(api.indexOf('public getUpcomingSchedule()'));
  assert.doesNotMatch(upcomingBlock, /catch\s*\(/, 'getUpcomingSchedule must throw on API failure');
});

test('JobsTabScreen refreshes on focus, preserves bookingType, and shows slotsError retry banner', () => {
  const src = read('src/screens/jobs/JobsTabScreen.tsx');
  assert.match(src, /useFocusEffect/);
  assert.match(src, /fetchAllScheduleSlots\(\)/);
  assert.match(src, /slotsError/);
  assert.match(src, /String\(slot\.bookingType\s*\|\|\s*''\)/);
  assert.match(src, /Retry/);
});

test('SlotsScreen refreshes scheduled bookings and availability on focus', () => {
  const src = read('src/screens/slots/SlotsScreen.tsx');
  assert.match(src, /useFocusEffect/);
  assert.match(src, /fetchAllScheduleSlots/);
  assert.match(src, /fetchAvailabilityData/);
});

test('AvailabilitySetupScreen checks backend save result before updating local state or navigating away', () => {
  const src = read('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.match(src, /const savedOk = await saveWeeklySchedule\(schedulePayload\);/);
  assert.match(src, /if \(!savedOk\)/);
});

test('fcmService and root layout handle notification tap navigation to booking details', () => {
  const fcm = read('src/services/fcmService.ts');
  const layout = read('app/_layout.tsx');
  const appCtx = read('src/state/AppContext.tsx');
  assert.match(fcm, /onNotificationResponse\(/);
  assert.match(fcm, /addNotificationResponseReceivedListener/);
  assert.match(fcm, /getLastNotificationResponseAsync/);
  assert.match(fcm, /onNotificationOpenedApp/);
  assert.match(fcm, /getInitialNotification/);
  assert.match(layout, /fcmService\.onNotificationResponse/);
  assert.match(layout, /pathname:\s*'\/jobs\/\[id\]'/);
  assert.match(appCtx, /jobId:\s*msg\.data\?\.bookingId/);
});

test('AppContext fetchAllScheduleSlots deduplicates bookings and surfaces partial/full failures', () => {
  const appCtx = read('src/state/AppContext.tsx');
  const block = appCtx.slice(appCtx.indexOf('const fetchAllScheduleSlots'), appCtx.indexOf('const updateSlotStatus'));
  assert.match(block, /Promise\.allSettled/);
  assert.match(block, /const seen = new Set<string>\(\);/);
  assert.match(block, /setSlotsError\(/);
});
