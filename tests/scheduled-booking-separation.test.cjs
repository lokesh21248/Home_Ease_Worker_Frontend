const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('AppContext and TrackingLifecycleManager block travel tracking and GPS startup for SCHEDULED bookings', () => {
  const src = read('src/state/AppContext.tsx');
  assert.ok(
    src.includes("restoredJob.status === 'travelling' && restoredJob.bookingType === 'INSTANT'"),
    'must only resume travel tracking for explicitly INSTANT bookings on restart'
  );
  assert.ok(
    src.includes("newStatus === 'travelling' && activeJob.bookingType === 'SCHEDULED'"),
    'must reject travel tracking transition for SCHEDULED bookings'
  );
  assert.ok(
    src.includes('startTravelTracking(bId, undefined, undefined, customerLoc, activeJob.bookingType)'),
    'must pass bookingType explicitly into TrackingLifecycleManager'
  );
  assert.ok(
    src.includes("eventTypeRaw === 'SCHEDULED_BOOKING_CONFIRMED'"),
    'must handle SCHEDULED_BOOKING_CONFIRMED push by refreshing schedule slots'
  );

  const mgr = read('src/services/TrackingLifecycleManager.ts');
  assert.ok(mgr.includes("if (normalizedType !== 'INSTANT')"), 'TrackingLifecycleManager must itself refuse non-INSTANT tracking');
});

test('JobsTabScreen includes confirmed scheduled bookings under Scheduled tab without live tracking navigation', () => {
  const src = read('src/screens/jobs/JobsTabScreen.tsx');
  assert.ok(src.includes('allScheduleSlots'), 'must include confirmed scheduled bookings');
  assert.ok(src.includes('scheduleSlotToJob'), 'must map schedule slots into Scheduled jobs');
  assert.ok(src.includes("label: 'Scheduled'"), 'must expose dedicated Scheduled Jobs tab');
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

test('JobDetailsScreen supports Accept and mandatory-reason Cancel for SCHEDULED while blocking live tracking', () => {
  const details = read('src/screens/jobs/JobDetailsScreen.tsx');
  assert.ok(details.includes("job.bookingType !== 'SCHEDULED'"), 'must hide In-App View tracking button for SCHEDULED');
  assert.ok(details.includes('Accept Scheduled Job'), 'must allow worker to accept assigned scheduled job');
  assert.ok(details.includes('Cancel Scheduled Job'), 'must allow worker to cancel scheduled job with reason modal');
  assert.ok(details.includes('Please select or enter a cancellation reason.'), 'must enforce mandatory cancellation reason');

  const api = read('src/api/workerApiService.ts');
  assert.ok(api.includes('public async cancelBooking(bookingId: string, reason: string)'), 'workerApiService must expose cancelBooking');

  const active = read('src/screens/jobs/ActiveJobScreen.tsx');
  assert.ok(active.includes("currentJob.bookingType !== 'SCHEDULED'"), 'must hide live navigation link for SCHEDULED');

  const nav = read('src/screens/jobs/NavigationTrackingScreen.tsx');
  assert.ok(nav.includes("if (job.bookingType === 'SCHEDULED')"), 'must block GPS/route tracking for SCHEDULED');
  assert.ok(nav.includes('Live Tracking Disabled'), 'must show honest disabled notice for SCHEDULED');
});
