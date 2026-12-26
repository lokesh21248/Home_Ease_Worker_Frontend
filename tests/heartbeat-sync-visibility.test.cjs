const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadWorkerApiWithMockClient(postImpl) {
  const fullPath = path.join(ROOT, 'src/api/workerApiService.ts');
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const client = {
    hasSignedSession: () => true,
    getUserId: () => '22222222-2222-4222-8222-222222222222',
    getAuthToken: () => 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ5OTk5OTk5OTl9.sig',
    get: async () => ({ status: 200, data: [] }),
    post: postImpl,
    put: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
    uploadFile: async () => ({ data: {} }),
  };

  const mocks = {
    axios: { __esModule: true, default: { post: async () => ({}) } },
    './client': { __esModule: true, default: client, apiClient: client, isJwtToken: () => true },
    './endpoints': {
      BASE_API_URL: 'https://api.example.test/api/v1',
      BASE_TRACKING_URL: 'https://api.example.test/api/v1',
      API_ENDPOINTS: {
        WORKER: { STREAM_PING: '/workers/stream/ping', LOCATION: '/workers/location' },
        BOOKINGS: { REQUESTS: '/workers/bookings/requests' },
      },
    },
    '../utils/uuid': { resolveBookingUuid: (a, b) => a || b || '', isValidUuid: () => true },
    '../services/workerEligibility': { parseEligibility: (x) => x },
  };

  const mod = { exports: {} };
  const customRequire = (specifier) => (Object.prototype.hasOwnProperty.call(mocks, specifier) ? mocks[specifier] : require(specifier));
  new Function('require', 'module', 'exports', '__dirname', '__filename', transpiled)(
    customRequire,
    mod,
    mod.exports,
    path.dirname(fullPath),
    fullPath
  );
  return mod.exports;
}

test('sendLocationHeartbeat warns safely when stream ping returns IGNORED or fails', async () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  try {
    const ignoredMod = loadWorkerApiWithMockClient(async (url) => {
      if (url === '/workers/stream/ping') {
        return { status: 200, data: { status: 'PONG', presence: 'IGNORED' } };
      }
      return { status: 200, data: 'OK' };
    });
    await ignoredMod.workerApiService.sendLocationHeartbeat(17.4485, 78.3748, '500081');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(warnings.some((w) => w.includes('presence=IGNORED')), true);

    warnings.length = 0;
    const failedMod = loadWorkerApiWithMockClient(async (url) => {
      if (url === '/workers/stream/ping') {
        const err = new Error('Server error Bearer eyJhbGciOiJIUzI1NiJ9.secret');
        err.response = { status: 503 };
        throw err;
      }
      return { status: 200, data: 'OK' };
    });
    await failedMod.workerApiService.sendLocationHeartbeat(17.4485, 78.3748, '500081');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(warnings.some((w) => w.includes('/workers/stream/ping failed (status=503)')), true);
    assert.equal(warnings.some((w) => /eyJhbGciOi/.test(w)), false);
  } finally {
    console.warn = origWarn;
  }
});

test('AppContext heartbeat loop does not silently swallow failures and refreshes eligibility', () => {
  const src = readRel('src/state/AppContext.tsx');
  assert.match(src, /const handleHeartbeatFailure = \(err: any\)/);
  assert.match(src, /heartbeatFailuresRef = React\.useRef\(0\)/);
  assert.match(src, /Location heartbeat failed \(attempt/);
  assert.match(src, /Failed to read GPS for heartbeat/);
  assert.match(src, /Initial online heartbeat failed/);
  assert.equal(
    /sendLocationHeartbeat\([^)]*\)\.catch\(\(\) => \{\}\)/.test(src),
    false,
    'sendLocationHeartbeat failures must never be silently swallowed'
  );
  assert.match(src, /void refreshEligibility\(\)/);
});
