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
  assert.equal(src.includes('#155EEF'), true, 'Should use #155EEF primary blue');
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
