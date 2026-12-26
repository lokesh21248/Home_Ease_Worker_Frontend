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

function loadWorkerApiWithMockClient(apiClientMock) {
  const endpoints = {
    BASE_API_URL: 'https://api.example.test/api/v1',
    BASE_TRACKING_URL: 'https://api.example.test/api/v1',
    API_ENDPOINTS: {
      BOOKINGS: { REQUESTS: '/workers/bookings/requests' },
    },
  };
  const clientMod = {
    __esModule: true,
    default: apiClientMock,
    apiClient: apiClientMock,
    isJwtToken: () => true,
  };
  return loadTsModule('src/api/workerApiService.ts', {
    axios: { __esModule: true, default: { post: async () => ({}) } },
    './client': clientMod,
    './endpoints': endpoints,
    '../utils/uuid': {
      resolveBookingUuid: (a, b) => a || b || '',
      isValidUuid: () => true,
    },
    '../services/workerEligibility': { parseEligibility: (x) => x },
  });
}

function makeSignedClient(getImpl, hasSession = true, userId = '11111111-1111-4111-8111-111111111111') {
  return {
    hasSignedSession: () => hasSession,
    getUserId: () => userId,
    getAuthToken: () => (hasSession ? 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ5OTk5OTk5OTl9.sig' : null),
    get: getImpl,
    post: async () => ({ data: {} }),
    put: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
    uploadFile: async () => ({ data: {} }),
  };
}

test('getJobRequests returns empty array ONLY on HTTP 200 with empty array payload', async () => {
  const modArr = loadWorkerApiWithMockClient(
    makeSignedClient(async () => ({ status: 200, data: [] }))
  );
  assert.deepEqual(await modArr.workerApiService.getJobRequests(), []);

  const modWrapped = loadWorkerApiWithMockClient(
    makeSignedClient(async () => ({ status: 200, data: { data: [] } }))
  );
  assert.deepEqual(await modWrapped.workerApiService.getJobRequests(), []);
});

test('getJobRequests throws typed BookingRequestsApiError for missing auth, 401, 403, 404, 500, timeout, network, and invalid body', async () => {
  const cases = [
    {
      name: 'missing session',
      client: makeSignedClient(async () => { throw new Error('should not call'); }, false),
      expectedKind: 'AUTH_REQUIRED',
      expectedStatus: 401,
      expectedRetryable: false,
    },
    {
      name: '401 unauthorized',
      client: makeSignedClient(async () => {
        const err = new Error('Request failed');
        err.response = { status: 401, data: { message: 'Token expired Bearer eyJhbGciOiJIUzI1NiJ9.abc.def' } };
        throw err;
      }),
      expectedKind: 'AUTH_REQUIRED',
      expectedStatus: 401,
      expectedRetryable: false,
    },
    {
      name: '403 forbidden',
      client: makeSignedClient(async () => {
        const err = new Error('Forbidden');
        err.response = { status: 403, data: { message: 'Role WORKER required' } };
        throw err;
      }),
      expectedKind: 'FORBIDDEN',
      expectedStatus: 403,
      expectedRetryable: false,
    },
    {
      name: '404 not found',
      client: makeSignedClient(async () => {
        const err = new Error('Not found');
        err.response = { status: 404, data: { message: 'Worker profile not found' } };
        throw err;
      }),
      expectedKind: 'NOT_FOUND',
      expectedStatus: 404,
      expectedRetryable: false,
    },
    {
      name: '500 server error',
      client: makeSignedClient(async () => {
        const err = new Error('Server error');
        err.response = { status: 500, data: { message: 'NullPointerException' } };
        throw err;
      }),
      expectedKind: 'SERVER_ERROR',
      expectedStatus: 500,
      expectedRetryable: true,
    },
    {
      name: 'timeout',
      client: makeSignedClient(async () => {
        const err = new Error('timeout of 15000ms exceeded');
        err.code = 'ECONNABORTED';
        throw err;
      }),
      expectedKind: 'TIMEOUT',
      expectedStatus: null,
      expectedRetryable: true,
    },
    {
      name: 'network error',
      client: makeSignedClient(async () => {
        throw new Error('Network Error');
      }),
      expectedKind: 'NETWORK_ERROR',
      expectedStatus: null,
      expectedRetryable: true,
    },
    {
      name: 'malformed HTTP 200 HTML/string response',
      client: makeSignedClient(async () => ({ status: 200, data: '<html>502</html>' })),
      expectedKind: 'INVALID_RESPONSE',
      expectedStatus: 200,
      expectedRetryable: true,
    },
  ];

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(JSON.stringify(args));
  try {
    for (const c of cases) {
      const mod = loadWorkerApiWithMockClient(c.client);
      await assert.rejects(
        () => mod.workerApiService.getJobRequests(),
        (err) => {
          assert.equal(err.kind, c.expectedKind, `${c.name}: kind`);
          assert.equal(err.status, c.expectedStatus, `${c.name}: status`);
          assert.equal(err.retryable, c.expectedRetryable, `${c.name}: retryable`);
          assert.equal(/eyJhbGciOi/.test(err.message), false, `${c.name}: must redact JWTs`);
          return true;
        }
      );
    }
    assert.equal(warnings.some((w) => /eyJhbGciOi/.test(w)), false, 'logs must never contain JWTs');
  } finally {
    console.warn = origWarn;
  }
});

test('mapBackendBookingToJob maps expiresAt and isJobOfferExpired identifies expired offers safely', () => {
  const { mapBackendBookingToJob, isJobOfferExpired } = loadTsModule('src/utils/bookingMapper.ts', {
    './schedule': {
      computeExpectedCompletionAt: () => null,
      formatIstTime: () => '10:00 AM',
      formatReadableDuration: (m) => `${m} mins`,
    },
  });

  const nowMs = Date.parse('2026-12-26T10:00:00.000Z');
  const expiredJob = mapBackendBookingToJob({
    bookingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    serviceName: 'Electrician',
    status: 'SEARCHING',
    expiresAt: '2026-12-26T09:59:59.000Z',
  });
  const liveJob = mapBackendBookingToJob({
    bookingId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    serviceName: 'Plumber',
    status: 'SEARCHING',
    expiresAt: '2026-12-26T10:02:00.000Z',
  });
  const noExpiryJob = mapBackendBookingToJob({
    bookingId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    serviceName: 'Cleaning',
    status: 'SEARCHING',
  });

  assert.equal(expiredJob.expiresAt, '2026-12-26T09:59:59.000Z');
  assert.equal(isJobOfferExpired(expiredJob, nowMs), true);
  assert.equal(isJobOfferExpired(liveJob, nowMs), false);
  assert.equal(isJobOfferExpired(noExpiryJob, nowMs), false);
  assert.equal(isJobOfferExpired({ expiresAt: 'not-a-date' }, nowMs), false);
});

test('webSocketService handles reconnect recovery, duplicate dedup, STOMP ERROR auth failure, account switch, and PII-safe logging', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  const prevWebSocket = global.WebSocket;
  const sockets = [];
  const logs = [];
  const origLog = console.log;
  const origWarn = console.warn;
  console.log = (...args) => logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  console.warn = (...args) => logs.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));

  class FakeWebSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = FakeWebSocket.CONNECTING;
      this.sent = [];
      sockets.push(this);
    }
    send(frame) { this.sent.push(frame); }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
      this.onclose?.({ code: 1000, reason: 'closed' });
    }
    open() {
      this.readyState = FakeWebSocket.OPEN;
      this.onopen?.({});
    }
    receive(raw) {
      this.onmessage?.({ data: raw });
    }
  }
  global.WebSocket = FakeWebSocket;

  const { webSocketService } = loadTsModule('src/services/webSocketService.ts', {
    '../api/endpoints': { BASE_API_URL: 'https://api.example.test/api/v1' },
    '../api/client': {
      apiClient: { getAuthToken: () => 'eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQ5OTk5OTk5OTl9.sig' },
      isJwtToken: () => true,
    },
  });

  try {
    const received = [];
    let reconnects = 0;
    const authErrors = [];
    webSocketService.onNewJobRequest((p) => received.push(p));
    webSocketService.onReconnect(() => { reconnects += 1; });
    webSocketService.onAuthFailure((m) => authErrors.push(m));

    const userA = '11111111-1111-4111-8111-111111111111';
    const workerA = '22222222-2222-4222-8222-222222222222';
    webSocketService.connect(userA, workerA);
    assert.equal(sockets.length, 1);
    sockets[0].open();
    sockets[0].receive('CONNECTED\nversion:1.2\n\n\0');
    assert.equal(reconnects, 0, 'initial connect must not fire onReconnect');
    assert.equal(sockets[0].sent.some((f) => f.includes(`/topic/worker/${userA}/requests`)), true);
    assert.equal(sockets[0].sent.some((f) => f.includes(`/topic/worker/${workerA}/requests`)), true);

    // Duplicate notifications on workerId and userId topics deliver once and never log PII
    const payload = JSON.stringify({
      bookingId: '99999999-9999-4999-8999-999999999999',
      type: 'NEW_JOB_REQUEST',
      status: 'SEARCHING',
      customerName: 'Secret Customer',
      customerPhone: '+919999988888',
    });
    sockets[0].receive(`MESSAGE\ndestination:/topic/worker/${workerA}/requests\n\n${payload}\0`);
    sockets[0].receive(`MESSAGE\ndestination:/topic/worker/${userA}/requests\n\n${payload}\0`);
    assert.equal(received.length, 1);
    assert.equal(logs.some((l) => l.includes('Secret Customer') || l.includes('9999988888')), false);

    // STOMP ERROR auth failure notifies listener
    sockets[0].receive('ERROR\nmessage:A verified sign-in is required to subscribe to partner updates.\n\n\0');
    assert.equal(authErrors.length, 1);

    // Drop -> reconnect restores subscriptions and fires onReconnect
    sockets[0].readyState = FakeWebSocket.CLOSED;
    sockets[0].onclose({ code: 1006, reason: 'lost' });
    t.mock.timers.tick(5000);
    assert.equal(sockets.length, 2);
    sockets[1].open();
    sockets[1].receive('CONNECTED\nversion:1.2\n\n\0');
    assert.equal(reconnects, 1);
    assert.equal(sockets[1].sent.some((f) => f.includes(`/topic/worker/${userA}/requests`)), true);
    assert.equal(sockets[1].sent.some((f) => f.includes(`/topic/worker/${workerA}/requests`)), true);

    // Account switch drops stale workerA subscription
    const userB = '33333333-3333-4333-8333-333333333333';
    webSocketService.connect(userB);
    assert.equal(sockets.length, 3);
    sockets[2].open();
    sockets[2].receive('CONNECTED\nversion:1.2\n\n\0');
    assert.equal(sockets[2].sent.some((f) => f.includes(`/topic/worker/${userB}/requests`)), true);
    assert.equal(sockets[2].sent.some((f) => f.includes(workerA)), false);

    // Explicit disconnect prevents spurious reconnects
    webSocketService.disconnect();
    t.mock.timers.tick(20000);
    assert.equal(sockets.length, 3);
  } finally {
    webSocketService.disconnect();
    global.WebSocket = prevWebSocket;
    console.log = origLog;
    console.warn = origWarn;
    t.mock.timers.reset();
  }
});

test('AppContext and UI screens recover on reconnect/foreground, send zone heartbeats, and render API errors instead of empty states', () => {
  const ctx = readRel('src/state/AppContext.tsx');
  assert.equal(ctx.includes('webSocketService.onReconnect('), true);
  assert.equal(ctx.includes("AppState.addEventListener('change'"), true);
  assert.equal(ctx.includes('isJobOfferExpired('), true);
  assert.equal(ctx.includes('sendLocationHeartbeat(next.lat, next.lng, primaryZoneRef.current)'), true);
  assert.equal(ctx.includes('const targetUserId = apiClient.getUserId() || worker.userId;'), true);
  assert.equal(ctx.includes('jobRequestsError'), true);

  const home = readRel('src/screens/dashboard/HomeDashboardScreen.tsx');
  assert.equal(home.includes('Could not load booking requests'), true);
  assert.equal(home.includes('jobRequestsError'), true);

  const reqScreen = readRel('src/screens/jobs/JobRequestsScreen.tsx');
  assert.equal(reqScreen.includes('Unable to Load Requests'), true);
  assert.equal(reqScreen.includes('jobRequestsError'), true);

  const modal = readRel('src/components/IncomingJobRequestModal.tsx');
  assert.equal(modal.includes('isJobOfferExpired(job)'), true);
});
