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

test('AvailabilitySetupScreen requires active working PIN codes, validates against backend service areas, and rejects duplicates', () => {
  const src = readRel('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.equal(
    src.includes("['500081', '500072', '500032', '500033', '500034', '500104']"),
    false,
    'Must not prefill hardcoded working pincodes'
  );
  assert.equal(src.includes('checkServiceablePincode(code)'), true, 'Must verify PIN against active admin service areas');
  assert.equal(src.includes('pincodesList.includes(code)'), true, 'Must reject duplicate PIN codes');
  assert.equal(src.includes('Add at least one active working PIN code'), true, 'Must require at least one active working PIN code');
  assert.equal(src.includes('Working PIN Codes'), true);
  assert.equal(src.includes('nextPins !== prevPins'), true, 'Should only call updateWorkingPincodes when changed');
});

test('HomeDashboardScreen treats NO_WORKING_PINCODES and ACCOUNT_BLOCKED as setup blockers and routes to AvailabilitySetup', () => {
  const src = readRel('src/screens/dashboard/HomeDashboardScreen.tsx');
  assert.match(src, /const SETUP_CODES = \['KYC_NOT_VERIFIED', 'NO_SERVICES', 'NO_WORKING_PINCODES', 'ACCOUNT_BLOCKED'\];/);
  assert.equal(src.includes("navigation.navigate('AvailabilitySetup', { isOnboarding: false })"), true);
});

test('ProfileScreen shows Working PIN Codes as required for booking dispatch', () => {
  const src = readRel('src/screens/profile/ProfileScreen.tsx');
  assert.equal(src.includes('Working PIN Codes'), true);
  assert.equal(src.includes('Preferred Areas (Optional)'), false);
});

test('AppContext and ServiceSelectionScreen do not wipe backend workingPincodes with empty arrays during service updates', () => {
  const appCtx = readRel('src/state/AppContext.tsx');
  assert.match(appCtx, /worker\.selectedServices\?\.length \? worker\.selectedServices : undefined/);
  assert.equal(appCtx.includes('Duplicate PIN code'), true, 'Must reject duplicate PIN codes in updateWorkingPincodes');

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
