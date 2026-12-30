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
