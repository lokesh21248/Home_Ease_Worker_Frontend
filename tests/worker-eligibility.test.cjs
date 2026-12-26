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

const {
  parseEligibility,
  parseNotEligibleError,
  describeAvailability,
  headerLocationText,
} = require('../src/services/workerEligibility.ts');

const ready = { state: 'ONLINE_READY', online: true, eligible: true, missingRequirements: [], presence: { checked: true, alive: true, ttlSeconds: 20 } };
const missingKyc = { code: 'KYC_NOT_VERIFIED', message: 'Upload your KYC documents to get verified.' };
const missingLoc = { code: 'LOCATION_REQUIRED', message: 'Turn on location so customers nearby can be matched to you.' };

test('"Online - Ready for bookings" is shown only when the backend says ONLINE_READY', () => {
  const view = describeAvailability(parseEligibility({ data: ready }));
  assert.equal(view.label, 'Online · Ready for bookings');
  assert.equal(view.switchOn, true);
  assert.equal(view.tone, 'ready');
});

test('with no backend answer the partner is never shown as online (a cached flag is not authoritative)', () => {
  const view = describeAvailability(null);
  assert.equal(view.switchOn, false);
  assert.doesNotMatch(view.label, /online/i);
  assert.equal(view.tone, 'unknown');
});

test('a self-contradictory or malformed answer is ignored rather than trusted', () => {
  // says ready yet lists something missing
  assert.equal(parseEligibility({ ...ready, missingRequirements: [missingKyc] }), null);
  // says ready but not online
  assert.equal(parseEligibility({ ...ready, online: false }), null);
  // unknown state, wrong types, garbage
  assert.equal(parseEligibility({ ...ready, state: 'MAYBE' }), null);
  assert.equal(parseEligibility({ state: 'OFFLINE', online: 'yes', eligible: true }), null);
  assert.equal(parseEligibility(null), null);
  assert.equal(parseEligibility('online'), null);
});

test('an ineligible partner sees the exact missing requirement and a working action', () => {
  const view = describeAvailability(parseEligibility({ state: 'INELIGIBLE', online: false, eligible: false, missingRequirements: [missingKyc] }));
  assert.equal(view.switchOn, false);
  assert.equal(view.label, 'Not ready for bookings');
  assert.equal(view.subtext, missingKyc.message);
  assert.deepEqual(view.action, { kind: 'COMPLETE_SETUP', label: 'Complete setup' });

  const several = describeAvailability(parseEligibility({ state: 'INELIGIBLE', online: false, eligible: false, missingRequirements: [missingKyc, missingLoc] }));
  assert.match(several.subtext, /1 more step/);
  assert.equal(several.action.kind, 'COMPLETE_SETUP');
});

test('only location missing: "Location required" with an Enable location action', () => {
  const view = describeAvailability(parseEligibility({ state: 'INELIGIBLE', online: false, eligible: false, missingRequirements: [missingLoc] }));
  assert.equal(view.label, 'Location required');
  assert.deepEqual(view.action, { kind: 'ENABLE_LOCATION', label: 'Enable location' });
  assert.equal(headerLocationText(parseEligibility({ state: 'INELIGIBLE', online: false, eligible: false, missingRequirements: [missingLoc] }), 'HITEC City'), 'Location required');
  assert.equal(headerLocationText(parseEligibility({ data: ready }), 'HITEC City'), 'HITEC City');
  assert.equal(headerLocationText(null, ''), 'Locating…');
});

test('online but no heartbeat yet is "getting ready", not ready; offline and eligible is plain offline', () => {
  const warming = describeAvailability(parseEligibility({ state: 'ONLINE_NOT_READY', online: true, eligible: true, missingRequirements: [] }));
  assert.equal(warming.label, 'Online · Getting ready');
  assert.equal(warming.switchOn, true);
  assert.equal(warming.tone, 'warning');

  const offline = describeAvailability(parseEligibility({ state: 'OFFLINE', online: false, eligible: true, missingRequirements: [] }));
  assert.equal(offline.label, 'Offline · Not receiving jobs');
  assert.equal(offline.switchOn, false);
});

test('a 409 WORKER_NOT_ELIGIBLE refusal is parsed with its missing list; other errors are not mistaken for it', () => {
  const parsed = parseNotEligibleError({ status: 409, code: 'WORKER_NOT_ELIGIBLE', message: missingKyc.message, missingRequirements: [missingKyc, missingLoc] });
  assert.equal(parsed.message, missingKyc.message);
  assert.deepEqual(parsed.missing.map((m) => m.code), ['KYC_NOT_VERIFIED', 'LOCATION_REQUIRED']);
  assert.equal(parseNotEligibleError({ status: 409, code: 'JOB_ALREADY_ACCEPTED' }), null);
  assert.equal(parseNotEligibleError(undefined), null);
  assert.equal(parseNotEligibleError('boom'), null);
});

test('ONLINE_READY is downgraded to ONLINE_NOT_READY when Redis presence is confirmed missing', () => {
  const parsed = parseEligibility({
    state: 'ONLINE_READY',
    online: true,
    eligible: true,
    missingRequirements: [],
    presence: { checked: true, alive: false },
  });
  assert.equal(parsed.state, 'ONLINE_NOT_READY');
  assert.equal(parsed.readyForBookings, false);
  const view = describeAvailability(parsed);
  assert.equal(view.label, 'Online · Getting ready');
  assert.equal(view.tone, 'warning');
});
