const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const moduleObj = { exports: {} };
  const localRequire = (reqPath) => {
    if (reqPath.startsWith('.')) {
      const resolvedNoExt = path.resolve(path.dirname(fullPath), reqPath);
      if (fs.existsSync(resolvedNoExt + '.ts')) {
        const rel = path.relative(ROOT, resolvedNoExt + '.ts');
        return loadTsModule(rel);
      }
    }
    return require(reqPath);
  };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(moduleObj.exports, localRequire, moduleObj);
  return moduleObj.exports;
}

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Worker schedule helpers detect buffered overlaps and format readable durations', () => {
  const sched = loadTsModule('src/utils/schedule.ts');
  assert.equal(sched.formatReadableDuration(45), '45 minutes');
  assert.equal(sched.formatReadableDuration(60), '1 hour');
  assert.equal(sched.formatReadableDuration(90), '1 hour 30 minutes');

  const completion = sched.computeExpectedCompletionAt('2026-12-07T10:00:00+05:30', 90);
  assert.equal(sched.formatIstTime(completion), '11:30 AM');

  // Existing booking 10:00-11:00 with 15 min buffer -> candidate 11:10-12:00 MUST overlap
  assert.equal(
    sched.hasScheduleOverlapWithBuffer(
      '2026-12-07T10:00:00+05:30',
      '2026-12-07T11:00:00+05:30',
      '2026-12-07T11:10:00+05:30',
      '2026-12-07T12:00:00+05:30',
      15
    ),
    true
  );

  // Candidate 11:20-12:20 respects 15 min buffer -> no conflict
  assert.equal(
    sched.hasScheduleOverlapWithBuffer(
      '2026-12-07T10:00:00+05:30',
      '2026-12-07T11:00:00+05:30',
      '2026-12-07T11:20:00+05:30',
      '2026-12-07T12:20:00+05:30',
      15
    ),
    false
  );
});

test('bookingMapper preserves workerPayoutSnapshot and maps extension completion fields', () => {
  const mapper = loadTsModule('src/utils/bookingMapper.ts');
  const job = mapper.mapBackendBookingToJob({
    bookingId: '11111111-1111-1111-1111-111111111111',
    serviceName: 'Deep Home Cleaning',
    scheduledAt: '2026-12-07T09:00:00+05:30',
    confirmedDurationMinutes: 60,
    extendedDurationMinutes: 30,
    workerBufferMinutes: 15,
    totalAmount: 1180,
    taxAmount: 180,
    workerPayoutSnapshot: 850,
    allowAdditionalTime: true,
    maxExtensionMinutes: 90,
  });

  assert.equal(job.netPayout, 850);
  assert.equal(job.confirmedDurationMinutes, 60);
  assert.equal(job.extendedDurationMinutes, 30);
  assert.equal(job.durationMinutes, 90);
  assert.equal(job.estimatedDuration, '1 hour 30 minutes');
  assert.equal(job.workerBufferMinutes, 15);
  assert.equal(job.scheduledTime.includes('9:00 AM'), true);
  assert.equal(job.scheduledTime.includes('10:30 AM'), true);
});

test('Worker API and ActiveJobScreen support conflict preservation and duration extensions', () => {
  const api = readRel('src/api/workerApiService.ts');
  assert.equal(api.includes('SCHEDULE_CONFLICT'), true);
  assert.equal(api.includes('requestBookingExtension'), true);
  assert.equal(api.includes('getBookingExtensions'), true);

  const ctx = readRel('src/state/AppContext.tsx');
  assert.equal(ctx.includes('previousActiveJob'), true);
  assert.equal(ctx.includes('hasScheduleOverlapWithBuffer'), true);
  assert.equal(ctx.includes('EXTENSION_APPROVED'), true);

  const active = readRel('src/screens/jobs/ActiveJobScreen.tsx');
  assert.equal(active.includes('CONFIRMED DURATION'), true);
  assert.equal(active.includes('EXPECTED COMPLETION'), true);
  assert.equal(active.includes('WORKER PAYOUT'), true);
  assert.equal(active.includes('Request Additional Time'), true);
});
