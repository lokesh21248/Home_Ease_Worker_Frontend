const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');

function loadTs(relPath, extraMocks = {}) {
  const filePath = path.join(root, relPath);
  const source = fs.readFileSync(filePath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const req = (id) => {
    if (id in extraMocks) return extraMocks[id];
    if (id.startsWith('./') || id.startsWith('../')) {
      const target = path.resolve(path.dirname(filePath), id + (id.endsWith('.ts') ? '' : '.ts'));
      if (fs.existsSync(target)) return loadTs(path.relative(root, target), extraMocks);
    }
    return require(id);
  };
  vm.runInNewContext(compiled, {
    require: req,
    module: mod,
    exports: mod.exports,
    process: { ...process, env: { ...process.env, ...extraMocks.__env } },
    console,
    Date,
    Math,
    Number,
    JSON,
    Promise,
    Set,
    Map,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  }, { filename: filePath });
  return mod.exports;
}

test('validateDeviceGpsFix enforces accuracy <= 50m, speed <= 70 m/s, non-zero coords, ordering and teleport guard', () => {
  const policy = loadTs('src/services/trackingPolicy.ts');
  const now = 1_760_000_000_000;
  const good = { latitude: 17.4485, longitude: 78.3748, heading: 90, speed: 6.5, accuracy: 12, timestamp: now - 1000 };
  assert.equal(policy.validateDeviceGpsFix(good, null, now).valid, true);

  assert.equal(policy.validateDeviceGpsFix({ ...good, latitude: 0, longitude: 0 }, null, now).reason, 'INVALID_COORDINATES');
  assert.equal(policy.validateDeviceGpsFix({ ...good, accuracy: 51 }, null, now).reason, 'ACCURACY_TOO_LOW');
  assert.equal(policy.validateDeviceGpsFix({ ...good, accuracy: 50 }, null, now).valid, true);
  assert.equal(policy.validateDeviceGpsFix({ ...good, speed: 75 }, null, now).reason, 'INVALID_SPEED');
  assert.equal(policy.validateDeviceGpsFix({ ...good, timestamp: now - 35_000 }, null, now).reason, 'INVALID_TIMESTAMP');
  assert.equal(policy.validateDeviceGpsFix({ ...good, timestamp: good.timestamp }, good, now).reason, 'DUPLICATE_OR_OUT_OF_ORDER');

  // 2 km jump in 2 s (~1000 m/s) rejected as impossible movement
  const teleport = { ...good, latitude: 17.4665, timestamp: good.timestamp + 2_000 };
  assert.equal(policy.validateDeviceGpsFix(teleport, good, now + 2_000).reason, 'IMPOSSIBLE_MOVEMENT');

  // 20 m step in 5 s accepted
  const step = { ...good, latitude: 17.44868, timestamp: good.timestamp + 5_000 };
  assert.equal(policy.validateDeviceGpsFix(step, good, now + 5_000).valid, true);
});

test('parseRetryAfterMs honors Retry-After header, applies bounded jitter, and caps at 30s', () => {
  const policy = loadTs('src/services/trackingPolicy.ts');
  // random = 0.5 -> zero jitter
  assert.equal(policy.parseRetryAfterMs(12, 0, () => 0.5), 12_000);
  assert.equal(policy.parseRetryAfterMs('18', 0, () => 0.5), 18_000);
  assert.equal(policy.parseRetryAfterMs(90, 0, () => 0.5), 30_000);
  // fallback to exponential backoff when no header
  assert.equal(policy.parseRetryAfterMs(undefined, 0, () => 0.5), 2_000);
  assert.equal(policy.parseRetryAfterMs(undefined, 1, () => 0.5), 4_000);
  assert.equal(policy.parseRetryAfterMs(undefined, 2, () => 0.5), 8_000);
  assert.equal(policy.parseRetryAfterMs(undefined, 3, () => 0.5), 16_000);
  assert.equal(policy.parseRetryAfterMs(undefined, 4, () => 0.5), 30_000);
  // bounded jitter around 10s -> [8s, 12s]
  assert.equal(policy.parseRetryAfterMs(10, 0, () => 0), 8_000);
  assert.equal(policy.parseRetryAfterMs(10, 0, () => 1), 12_000);
});

test('clampRecommendedUploadInterval bounds server cadence hints to 3s-5s', () => {
  const policy = loadTs('src/services/trackingPolicy.ts');
  assert.equal(policy.clampRecommendedUploadInterval(3000, 5000), 3000);
  assert.equal(policy.clampRecommendedUploadInterval(500, 5000), 5000);
  assert.equal(policy.clampRecommendedUploadInterval(1500, 5000), 3000);
  assert.equal(policy.clampRecommendedUploadInterval(12000, 5000), 5000);
  assert.equal(policy.clampRecommendedUploadInterval(undefined, 5000), 5000);
});

test('missingDeviceFix supports fast 10s watchdog recovery threshold', () => {
  const policy = loadTs('src/services/trackingPolicy.ts');
  assert.equal(policy.MISSING_FIX_RECOVERY_MS, 10_000);
  assert.equal(policy.missingDeviceFix(109_999, 100_000, null, policy.MISSING_FIX_RECOVERY_MS), false);
  assert.equal(policy.missingDeviceFix(110_000, 100_000, null, policy.MISSING_FIX_RECOVERY_MS), true);
  assert.equal(policy.missingDeviceFix(120_000, 100_000, 115_000, policy.MISSING_FIX_RECOVERY_MS), false);
  assert.equal(policy.missingDeviceFix(125_000, 100_000, 115_000, policy.MISSING_FIX_RECOVERY_MS), true);
});

test('PendingTravelFix persists clientSequence and isolates fixes by assignmentVersion', async () => {
  const store = new Map();
  const mockStorage = async () => ({
    getItemAsync: async (k) => store.get(k) ?? null,
    setItemAsync: async (k, v) => { store.set(k, v); },
    deleteItemAsync: async (k) => { store.delete(k); },
  });
  const { PendingTravelFix } = loadTs('src/services/trackingOffline.ts');
  const buf = new PendingTravelFix(mockStorage);
  const now = Date.now();
  const fix = { latitude: 17.4485, longitude: 78.3748, heading: 120, speed: 5, accuracy: 10, timestamp: now - 2000, clientSequence: 7 };

  const saved = await buf.save({ bookingId: 'b-1', userId: 'u-1', assignmentVersion: 'v1' }, fix);
  assert.equal(saved, true);

  // Same trip + version restores with clientSequence preserved
  const restored = await buf.restore({ bookingId: 'b-1', userId: 'u-1', assignmentVersion: 'v1' });
  assert.equal(restored?.clientSequence, 7);

  // Reassigned generation v2 must reject and clear v1 buffered fix
  const wrongVersion = await buf.restore({ bookingId: 'b-1', userId: 'u-1', assignmentVersion: 'v2' });
  assert.equal(wrongVersion, null);
  assert.equal(store.size, 0);
});

test('workerApiService source wires clientSequence, Retry-After header, and zero raw credential logs', () => {
  const src = fs.readFileSync(path.join(root, 'src/api/workerApiService.ts'), 'utf8');
  assert.match(src, /payload\.clientSequence\s*=\s*clientSequence/);
  assert.match(src, /retry-after/);
  assert.match(src, /retryAfterSeconds/);
  assert.doesNotMatch(src, /console\.(log|warn|error)\([^)]*Authorization/);
});

test('GPS acknowledgement requires a matching persisted fix and separates duplicate conflict from closure', () => {
  const { classifyGpsReceipt } = loadTs('src/services/trackingPolicy.ts');
  const fix = {timestamp: 12345000, clientSequence: 9};
  const classify = (status, body) => classifyGpsReceipt(status, body, 'b1', fix, true);
  const saved = {...fix, bookingId:'b1', sequenceNumber:12};
  assert.equal(classify(200, {status:'SUCCESS', data:saved}), 'OK');
  assert.equal(classify(200, {success:true, trackingActive:true, sequenceNumber:12}), 'OK');
  assert.equal(classify(200, {success:true, trackingActive:true}), 'RETRY');
  assert.equal(classify(200, {success:false, status:'NOT_FOUND'}), 'RETRY');
  assert.equal(classify(200, {status:'SUCCESS', data:{...saved, bookingId:'b2'}}), 'RETRY');
  assert.equal(classify(200, {status:'SUCCESS', data:{...saved, timestamp:1}}), 'DROP_FRAME');
  assert.equal(classify(200, {status:'SUCCESS', data:{...saved, clientSequence:8}}), 'DROP_FRAME');
  assert.equal(classify(200, null), 'RETRY');
  assert.equal(classify(409, {status:'DUPLICATE_REJECTED'}), 'DROP_FRAME');
  assert.equal(classify(409, {code:'TRACKING_NOT_ACTIVE'}), 'STOP_TRACKING');
  assert.equal(classify(410, {code:'TRACKING_CLOSED'}), 'STOP_TRACKING');
  assert.equal(classify(503, {status:'SUCCESS', data:saved}), 'RETRY');
});

test('production builds disable simulated Firebase OTP tokens and fake push permissions', async () => {
  const { firebaseAuthService } = loadTs('src/services/firebaseAuthService.ts');
  await assert.rejects(() => firebaseAuthService.signInWithPhoneNumber('9876543210'), /Simulated Firebase OTP is disabled/);
  await assert.rejects(() => firebaseAuthService.confirmVerificationCode('123456'), /disabled/);

  const fbSrc = fs.readFileSync(path.join(root, 'src/services/firebaseAuthService.ts'), 'utf8');
  assert.doesNotMatch(fbSrc, /mock_firebase_jwt_token_/);
  assert.doesNotMatch(fbSrc, /mockValidOtp/);

  const fcmSrc = fs.readFileSync(path.join(root, 'src/services/fcmService.ts'), 'utf8');
  assert.match(fcmSrc, /typeof __DEV__ !== 'undefined' && __DEV__ === true/);
});
