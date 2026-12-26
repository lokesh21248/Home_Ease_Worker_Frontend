const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTs(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(
    mod.exports,
    (id) => {
      if (id.startsWith('.')) {
        const candidate = path.resolve(path.dirname(fullPath), id);
        if (fs.existsSync(candidate + '.ts')) {
          return loadTs(path.relative(ROOT, candidate + '.ts'));
        }
        if (fs.existsSync(path.join(candidate, 'index.ts'))) {
          return loadTs(path.relative(ROOT, path.join(candidate, 'index.ts')));
        }
      }
      return require(id);
    },
    mod
  );
  return mod.exports;
}

test('AvailabilitySetupScreen has no hardcoded default working pincodes and does not require a minimum pincode count', () => {
  const src = readRel('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.equal(
    src.includes("['500081', '500072', '500032', '500033', '500034', '500104']"),
    false,
    'Must not prefill hardcoded working pincodes'
  );
  assert.equal(
    src.includes('At least 1 active working pincode is required'),
    false,
    'Must allow removing the last preferred pincode without blocking'
  );
  assert.equal(
    src.includes('Bookings created in these postal pincodes will match and dispatch to your account'),
    false,
    'Must not claim dispatch is restricted strictly to configured pincodes'
  );
  assert.equal(src.includes('Preferred Areas (Optional)'), true);
  assert.equal(src.includes('nextPins !== prevPins'), true, 'Should only call updateWorkingPincodes when changed');
});

test('HomeDashboardScreen does not treat NO_WORKING_PINCODES as a client-side setup banner blocker', () => {
  const src = readRel('src/screens/dashboard/HomeDashboardScreen.tsx');
  assert.match(src, /const SETUP_CODES = \['KYC_NOT_VERIFIED', 'NO_SERVICES'\];/);
  assert.equal(src.includes('services and pincodes are selected'), false);
});

test('ProfileScreen frames working areas as optional rather than required operating pincodes', () => {
  const src = readRel('src/screens/profile/ProfileScreen.tsx');
  assert.equal(src.includes('Operating Pincodes'), false);
  assert.equal(src.includes('Configure Operating Pincodes'), false);
  assert.equal(src.includes('Preferred Areas (Optional)'), true);
});

test('AppContext and ServiceSelectionScreen do not wipe backend workingPincodes with empty arrays during service updates', () => {
  const appCtx = readRel('src/state/AppContext.tsx');
  assert.match(appCtx, /worker\.workingPincodes\?\.length \? worker\.workingPincodes : undefined/);
  assert.equal(appCtx.includes('fetchJobRequests') && !/\.filter\([^)]*pincode/i.test(appCtx), true);

  const svcSel = readRel('src/screens/auth/ServiceSelectionScreen.tsx');
  assert.match(svcSel, /worker\.workingPincodes\?\.length \? worker\.workingPincodes : undefined/);
});

test('bookingMapper preserves customer address pincode and cross-pincode bookings (e.g. Kukatpally worker, KPHB customer) without filtering', () => {
  const { mapBackendBookingToJob } = loadTs('src/utils/bookingMapper.ts');
  const job = mapBackendBookingToJob({
    bookingId: '11111111-2222-4333-8444-555555555555',
    serviceName: 'AC Servicing',
    servicePincode: '500085', // KPHB
    address: 'KPHB Phase 3, Hyderabad',
    city: 'Hyderabad',
    status: 'SEARCHING',
    price: 599,
    pinCode: '4821',
  });
  assert.equal(job.location.pincode, '500085');
  assert.equal(job.location.address, 'KPHB Phase 3, Hyderabad');
  assert.equal(job.pinCode, undefined, 'Doorstep arrival PIN must stay hidden from worker app');
});

test('Doorstep 4-digit arrival PIN verification and customer address pincode display remain intact', () => {
  assert.equal(readRel('src/api/workerApiService.ts').includes('pinCode: pinCode.trim()'), true);
  assert.equal(readRel('src/components/LocationCard.tsx').includes('PIN Code: {pincode}'), true);
  assert.equal(readRel('src/screens/jobs/ActiveJobScreen.tsx').includes('pincode={currentJob.location.pincode}'), true);
  assert.equal(readRel('src/screens/jobs/JobDetailsScreen.tsx').includes('job.location.pincode'), true);
});
