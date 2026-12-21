const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('ServiceSelectionScreen saves canonical serviceIds without N+1 getSubServices fan-out', () => {
  const src = readRel('src/screens/auth/ServiceSelectionScreen.tsx');
  assert.equal(src.includes('getSubServices('), false, 'Should not call getSubServices fan-out per service');
  assert.equal(src.includes('updateWorkerServices('), true);
  assert.equal(src.includes('validSelectedIds'), true);
  assert.equal(src.includes('Service Categories'), false, 'Should not present multi-level Category branding');
  assert.equal(src.includes('colors.primary'), true, 'Service selection should use the shared primary color');
  assert.match(readRel('src/theme/colors.ts'), /primary:\s*'#233E86'/, 'Shared primary matches the partner design reference');
});

test('AppContext maps backend basePrice and estimatedMinutes without fake fallback prices', () => {
  const src = readRel('src/state/AppContext.tsx');
  assert.equal(src.includes('item.basePrice || 299'), false, 'Should not fall back to fake 299 price');
  assert.equal(src.includes("Number(sub.basePrice || sub.price || 199)"), false, 'Should not fall back to fake 199 price');
  assert.equal(src.includes('item.defaultSubServiceId'), true);
  assert.equal(src.includes('kycData.serviceIds ?? worker.selectedServices'), true);
});

test('ProfileScreen uses Services-Only labels and does not hardcode fallback working pincodes or mock avatar', () => {
  const src = readRel('src/screens/profile/ProfileScreen.tsx');
  assert.equal(src.includes("['500081', '500072'"), false, 'Should not show fake default working pincodes');
  assert.equal(src.includes('unsplash.com'), false, 'Should not use hardcoded Unsplash avatar');
  assert.equal(src.includes('Account & Trade Management'), false);
  assert.equal(src.includes('My Services'), true);
  assert.equal(src.includes('Bookable Services'), true);
});

test('ServiceSelectionScreen provides large list rows, loading, empty, error and retry states', () => {
  const src = readRel('src/screens/auth/ServiceSelectionScreen.tsx');
  assert.equal(src.includes('servicesLoading'), true);
  assert.equal(src.includes('servicesError'), true);
  assert.equal(src.includes('refreshServicesCatalog'), true);
  assert.equal(src.includes('serviceRow'), true);
  assert.equal(src.includes('checkboxBox'), true);
});

test('SupportScreen and AvailabilitySetupScreen align with Services-Only architecture', () => {
  const supportSrc = readRel('src/screens/support/SupportScreen.tsx');
  assert.equal(supportSrc.includes('Service Categories'), false);
  assert.equal(supportSrc.includes('My Services'), true);
  const availSrc = readRel('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.equal(availSrc.includes('serviceIds: worker.selectedServices'), true);
});

test('Worker app supports service approval requests, task/payout display, and STOMP catalog sync', () => {
  const endpoints = readRel('src/api/endpoints.ts');
  assert.equal(endpoints.includes('SERVICES_REQUEST_APPROVAL'), true);

  const apiSvc = readRel('src/api/workerApiService.ts');
  assert.equal(apiSvc.includes('requestServiceApproval'), true);

  const mapper = readRel('src/utils/bookingMapper.ts');
  assert.equal(mapper.includes('workerPayoutSnapshot'), true);
  assert.equal(mapper.includes('includedTasks'), true);
  assert.equal(mapper.includes('requireCompletionPhoto'), true);

  const sel = readRel('src/screens/auth/ServiceSelectionScreen.tsx');
  assert.equal(sel.includes('Request Admin Approval for Selected'), true);
  assert.equal(sel.includes('approvalStatus'), true);

  const card = readRel('src/components/BookingRequestCard.tsx');
  assert.equal(card.includes('Payout ₹'), true);
  assert.equal(card.includes('job.includedTasks'), true);

  const activeJob = readRel('src/screens/jobs/ActiveJobScreen.tsx');
  assert.equal(activeJob.includes('Required duration'), true);
  assert.equal(activeJob.includes('Your partner payout'), true);
  assert.equal(activeJob.includes('Included Tasks:'), true);

  const ws = readRel('src/services/webSocketService.ts');
  assert.equal(ws.includes('/topic/services/updates'), true);
  assert.equal(ws.includes('onServiceCatalogUpdate'), true);
});

test('Worker onboarding supports real KYC photo picking, gender/dob/experience sync, onboarding approval requests, and 0.80 fallback payout', () => {
  const docScreen = readRel('src/screens/auth/DocumentUploadScreen.tsx');
  assert.equal(docScreen.includes('expo-image-picker'), true);
  assert.equal(docScreen.includes('launchImageLibraryAsync'), true);
  assert.equal(docScreen.includes('launchCameraAsync'), true);
  assert.equal(docScreen.includes('requireOtpSessionOrRedirect'), true);
  assert.equal(docScreen.includes('PAN_REGEX'), true);
  assert.equal(docScreen.includes('panDocUrl'), true);
  assert.equal(docScreen.includes('aadhaarDocUrl'), true);

  const profScreen = readRel('src/screens/auth/ProfileSetupScreen.tsx');
  assert.equal(profScreen.includes('expo-image-picker'), true);
  assert.equal(profScreen.includes('unsplash.com'), false);

  const createScreen = readRel('src/screens/auth/CreateAccountScreen.tsx');
  assert.equal(createScreen.includes('gender: gender.toUpperCase()'), true);
  assert.equal(createScreen.includes('dob: dob.trim()'), true);
  assert.equal(createScreen.includes('at least 18 years old'), true);

  const availScreen = readRel('src/screens/auth/AvailabilitySetupScreen.tsx');
  assert.equal(availScreen.includes('experienceYears:'), true);
  assert.equal(availScreen.includes('gender: worker.gender'), true);

  const apiSvc = readRel('src/api/workerApiService.ts');
  assert.equal(apiSvc.includes('kycStatus: resData?.kycStatus'), true);
  assert.equal(apiSvc.includes('resolveMimeType'), true);

  const selScreen = readRel('src/screens/auth/ServiceSelectionScreen.tsx');
  assert.equal(selScreen.includes('{!isOnboarding &&'), false);
  assert.equal(selScreen.includes('blockedSelections'), true);

  const mapper = readRel('src/utils/bookingMapper.ts');
  assert.equal(mapper.includes('preTaxAmount'), true);
  assert.equal(mapper.includes('0.80'), true);
});
