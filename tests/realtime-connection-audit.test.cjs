const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function readRel(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }
    return require(specifier);
  };
  const fn = new Function('require', 'module', 'exports', '__dirname', '__filename', transpiled);
  fn(customRequire, mod, mod.exports, path.dirname(fullPath), fullPath);
  return mod.exports;
}

function loadWorkerApiWithMockClient(apiClientMock, axiosPostImpl = async () => ({ status: 200, data: {} })) {
  const endpoints = {
    BASE_API_URL: 'https://api.example.test/api/v1',
    BASE_TRACKING_URL: 'https://api.example.test/api/v1',
    API_ENDPOINTS: {
      WORKER: {
        STREAM_PING: '/workers/stream/ping',
        LOCATION: '/workers/location',
      },
      BOOKINGS: {
        REQUESTS: '/workers/bookings/requests',
      },
    },
  };
  const clientMod = {
    __esModule: true,
    default: apiClientMock,
    apiClient: apiClientMock,
    isJwtToken: () => true,
  };
  return loadTsModule('src/api/workerApiService.ts', {
    axios: { __esModule: true, default: { post: axiosPostImpl } },
    './client': clientMod,
    './endpoints': endpoints,
    '../utils/uuid': {
      resolveBookingUuid: (a, b) => a || b || '',
      isValidUuid: () => true,
    },
    '../services/workerEligibility': { parseEligibility: (x) => x },
  });
}

test('endpoints.ts defaults to active gateway 52-65-234-74 instead of retired 3-108-55-219', () => {
  const endpointsSrc = readRel('src/api/endpoints.ts');
  assert.equal(endpointsSrc.includes('3-108-55-219'), false);
  assert.equal(endpointsSrc.includes('52-65-234-74.sslip.io'), true);
});

test('getWorkerJobsStrict fails closed with AUTH_REQUIRED instead of returning empty array without session', async () => {
  const api = loadWorkerApiWithMockClient({
    hasSignedSession: () => false,
    getUserId: () => 'worker-1',
    getAuthToken: () => null,
    get: async () => ({ status: 200, data: [] }),
    post: async () => ({ status: 200, data: {} }),
  });
  await assert.rejects(
    api.workerApiService.getWorkerJobsStrict(),
    (err) => err && err.kind === 'AUTH_REQUIRED' && err.code === 'AUTH_REQUIRED' && err.status === 401
  );
});

test('HTTP 429 rate-limit error is retryable in classifyBookingRequestError and publishLiveLocation parses HTTP-date Retry-After', async () => {
  const futureDate = new Date(Date.now() + 25_000).toUTCString();
  const api = loadWorkerApiWithMockClient(
    {
      hasSignedSession: () => true,
      getUserId: () => 'worker-1',
      getAuthToken: () => 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ5OTk5OTk5OTl9.sig',
      get: async () => ({ status: 200, data: [] }),
      post: async () => ({ status: 200, data: {} }),
    },
    async () => {
      const err = new Error('Too Many Requests');
      err.response = {
        status: 429,
        headers: { 'retry-after': futureDate },
        data: { message: 'Rate limit exceeded' },
      };
      throw err;
    }
  );

  const classified = api.classifyBookingRequestError({ response: { status: 429 }, message: 'Too Many Requests' });
  assert.equal(classified.kind, 'RATE_LIMITED');
  assert.equal(classified.retryable, true);

  const res = await api.workerApiService.publishLiveLocation({
    bookingId: '11111111-1111-4111-8111-111111111111',
    lat: 17.4485,
    lng: 78.3748,
    accuracy: 8,
    timestamp: Date.now(),
  });
  assert.equal(res.status, 429);
  assert.equal(res.retryAfterSeconds >= 20 && res.retryAfterSeconds <= 30, true);
});

test('webSocketService ignores late onclose from superseded socket during account switch and clears dedupe cache on disconnect', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const sockets = [];
  const origWebSocket = global.WebSocket;
  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.CONNECTING;
      this.sent = [];
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.push(this);
    }
    send(frame) {
      this.sent.push(frame);
    }
    open() {
      this.readyState = FakeWebSocket.OPEN;
      this.onopen?.({});
    }
    receive(raw) {
      this.onmessage?.({ data: raw });
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
      this.onclose?.({ code: 1000, reason: 'closed' });
    }
  }
  global.WebSocket = FakeWebSocket;

  const origConsoleLog = console.log;
  const origConsoleWarn = console.warn;
  console.log = () => {};
  console.warn = () => {};

  const token = 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ5OTk5OTk5OTl9.sig';
  try {
    const wsMod = loadTsModule('src/services/webSocketService.ts', {
      '../api/endpoints': { BASE_API_URL: 'https://api.example.test/api/v1' },
      '../api/client': {
        apiClient: { getAuthToken: () => token },
        isJwtToken: (tok) => typeof tok === 'string' && tok.split('.').length === 3,
      },
    });
    const svc = wsMod.webSocketService;

    svc.connect('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
    assert.equal(sockets.length, 1);
    const socketA = sockets[0];
    socketA.open();
    socketA.receive('CONNECTED\nversion:1.2\n\n\0');

    // Switch account immediately: supersedes socketA with socketB
    svc.connect('33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444');
    assert.equal(sockets.length, 2);
    const socketB = sockets[1];
    socketB.open();
    socketB.receive('CONNECTED\nversion:1.2\n\n\0');

    // Late asynchronous close from socketA must NOT clear socketB or mark service disconnected
    socketA.onclose?.({ code: 1000, reason: 'superseded' });
    assert.equal(svc.isConnected(), true);

    // Clean disconnect stops retries and resets connected state
    svc.disconnect();
    assert.equal(svc.isConnected(), false);
  } finally {
    t.mock.timers.reset();
    global.WebSocket = origWebSocket;
    console.log = origConsoleLog;
    console.warn = origConsoleWarn;
  }
});

test('AppContext logout and TrackingLifecycleManager headless guard preserve session hygiene', () => {
  const appCtx = readRel('src/state/AppContext.tsx');
  assert.equal(appCtx.includes('webSocketService.disconnect()'), true);
  assert.equal(appCtx.includes('workerTrackingLifecycle.stopAll'), true);
  assert.equal(appCtx.includes('saveDutyStatus(false)'), true);

  const lifecycle = readRel('src/services/TrackingLifecycleManager.ts');
  assert.match(lifecycle, /void this\.stopTracking\(undefined,\s*'AUTH_REQUIRED',\s*false\)/);
});
