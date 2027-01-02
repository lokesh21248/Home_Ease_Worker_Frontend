const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('AppContext blocks travel tracking and GPS startup for SCHEDULED bookings', () => {
  const src = read('src/state/AppContext.tsx');
  assert.ok(
    src.includes("restoredJob.status === 'travelling' && restoredJob.bookingType !== 'SCHEDULED'"),
    'must not resume travel tracking for SCHEDULED bookings on restart'
  );
  assert.ok(
    src.includes("newStatus === 'travelling' && activeJob.bookingType === 'SCHEDULED'"),
    'must reject travel tracking transition for SCHEDULED bookings'
  );
  assert.ok(
    src.includes("eventTypeRaw === 'SCHEDULED_BOOKING_CONFIRMED'"),
    'must handle SCHEDULED_BOOKING_CONFIRMED push by refreshing schedule slots'
  );
});

test('JobsTabScreen includes confirmed scheduled bookings from allScheduleSlots without manual accept buttons', () => {
  const src = read('src/screens/jobs/JobsTabScreen.tsx');
  assert.ok(src.includes('allScheduleSlots'), 'must include confirmed scheduled bookings');
  assert.ok(src.includes('scheduleSlotToJob'), 'must map schedule slots into Upcoming jobs');
  assert.ok(
    src.includes("onAccept={item.bookingType === 'SCHEDULED' ? undefined"),
    'must not show manual Accept on auto-assigned scheduled bookings'
  );
  assert.ok(
    src.includes("onNavigate={item.bookingType === 'SCHEDULED' ? undefined"),
    'must not navigate to live tracking screen for scheduled bookings'
  );
});

test('ScheduledBookingCard displays customer phone, address, duration, status, and payout', () => {
  const src = read('src/components/ScheduledBookingCard.tsx');
  assert.ok(src.includes('customerPhone?: string'));
  assert.ok(src.includes('payoutAmount'));
  assert.ok(src.includes('BookingStatusBadge'));
});

test('JobDetailsScreen, ActiveJobScreen, and NavigationTrackingScreen block in-app live tracking for SCHEDULED', () => {
  const details = read('src/screens/jobs/JobDetailsScreen.tsx');
  assert.ok(details.includes("job.bookingType !== 'SCHEDULED'"), 'must hide In-App View tracking button for SCHEDULED');
  assert.ok(details.includes('Back to Scheduled Bookings'), 'must not require manual accept footer on SCHEDULED');

  const active = read('src/screens/jobs/ActiveJobScreen.tsx');
  assert.ok(active.includes("currentJob.bookingType !== 'SCHEDULED'"), 'must hide live navigation link for SCHEDULED');

  const nav = read('src/screens/jobs/NavigationTrackingScreen.tsx');
  assert.ok(nav.includes("if (job.bookingType === 'SCHEDULED')"), 'must block GPS/route tracking for SCHEDULED');
  assert.ok(nav.includes('Live Tracking Disabled'), 'must show honest disabled notice for SCHEDULED');
});

test('Defense-in-depth: TrackingLifecycleManager, HomeDashboard, ActiveJobCard, ActiveJobScreen, and routes isolate SCHEDULED tracking while keeping scheduled completion workflow', () => {
  const tlm = read('src/services/TrackingLifecycleManager.ts');
  assert.match(tlm, /bookingType\?:\s*string \| null/);
  assert.match(tlm, /String\(bookingType \|\| ''\)\.trim\(\)\.toUpperCase\(\) === 'SCHEDULED'/);

  const dash = read('src/screens/dashboard/HomeDashboardScreen.tsx');
  assert.match(dash, /activeJob\.status === 'travelling' && !scheduledJob/);

  const activeCard = read('src/components/ActiveJobCard.tsx');
  assert.match(activeCard, /accepted:\s*isScheduled \? 'Manage appointment' : 'Start travelling'/);

  const activeScreen = read('src/screens/jobs/ActiveJobScreen.tsx');
  assert.match(activeScreen, /SCHEDULED_STATUS_STEPS/);
  assert.match(activeScreen, /Arrive at customer location/);

  const details = read('src/screens/jobs/JobDetailsScreen.tsx');
  assert.match(details, /Manage Scheduled Appointment/);

  const navHelper = read('src/utils/navigationHelper.ts');
  assert.match(navHelper, /google\.com\/maps\/search\/\?api=1&query=/);
});

test('SlotsScreen is registered as a root Stack route (/slots) rather than a hidden href:null tab', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'app/slots.tsx')), 'app/slots.tsx must exist');
  assert.ok(!fs.existsSync(path.join(ROOT, 'app/(tabs)/slots.tsx')), 'hidden app/(tabs)/slots.tsx must be removed');
  assert.match(read('app/_layout.tsx'), /<Stack\.Screen name="slots"/);
  assert.doesNotMatch(read('app/(tabs)/_layout.tsx'), /name="slots"/);
  const nav = read('src/navigation/useAppNavigation.ts');
  assert.match(nav, /router\.push\('\/slots'\)/);
  assert.doesNotMatch(nav, /\/\(tabs\)\/slots/);
});
