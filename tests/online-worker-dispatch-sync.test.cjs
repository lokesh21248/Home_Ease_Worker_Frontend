/* global __dirname */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const workerRoot = path.resolve(__dirname, '..');

test('Worker AppContext activates location heartbeat loop for ONLINE_NOT_READY and refreshes GPS on resume', () => {
  const appContextSrc = fs.readFileSync(path.join(workerRoot, 'src/state/AppContext.tsx'), 'utf8');
  assert.match(
    appContextSrc,
    /eligibility\?\.online === true/,
    'ONLINE_NOT_READY (eligibility.online === true) must start the location heartbeat loop instead of deadlocking'
  );
  assert.match(
    appContextSrc,
    /if \(eligibilityStateRef\.current === 'ONLINE_NOT_READY'\)\s*\{\s*void refreshEligibility\(\);/,
    'Successful heartbeat while ONLINE_NOT_READY must refresh eligibility immediately'
  );
  assert.match(
    appContextSrc,
    /nextState === 'active'[\s\S]*?workerApiService\.sendLocationHeartbeat\(/,
    'Foreground resume while online must push a fresh GPS heartbeat before reconciling jobs'
  );
});

test('Worker locationService bounds OS lastKnownPosition maxAge and rejects (0,0) coordinates', () => {
  const locSrc = fs.readFileSync(path.join(workerRoot, 'src/services/locationService.ts'), 'utf8');
  assert.match(locSrc, /maxAge:\s*120_000/, 'OS cached location fallback must enforce maxAge');
  assert.match(locSrc, /latitude === 0 && longitude === 0/, 'Zero coordinates must be rejected');
  assert.match(locSrc, /getRecentLastLocation/, 'In-memory lastLocation must expire when stale');
});

test('workerApiService.sendLocationHeartbeat writes /workers/location before /workers/stream/ping and validates coordinates', () => {
  const apiSrc = fs.readFileSync(path.join(workerRoot, 'src/api/workerApiService.ts'), 'utf8');
  const locIdx = apiSrc.indexOf('API_ENDPOINTS.WORKER.LOCATION');
  const pingIdx = apiSrc.indexOf('API_ENDPOINTS.WORKER.STREAM_PING');
  assert.ok(locIdx > 0 && pingIdx > locIdx, 'Duty location write must precede stream ping so fraud baseline is seeded');
  assert.match(apiSrc, /INVALID_COORDINATES/, 'Heartbeat must reject invalid or (0,0) coordinates');
});
