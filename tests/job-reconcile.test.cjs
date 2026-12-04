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

const { reconcileActiveJob, backendStatusToJobStatus, MISSES_BEFORE_CLEAR } = require('../src/services/jobReconcile.ts');

test('backend stages map to the app statuses', () => {
  assert.equal(backendStatusToJobStatus('ACCEPTED'), 'accepted');
  assert.equal(backendStatusToJobStatus('on_the_way'), 'travelling');
  assert.equal(backendStatusToJobStatus('ARRIVED'), 'arrived');
  assert.equal(backendStatusToJobStatus('IN_PROGRESS'), 'started');
  assert.equal(backendStatusToJobStatus('EXPIRED'), 'cancelled');
  assert.equal(backendStatusToJobStatus('SEARCHING'), null);
  assert.equal(backendStatusToJobStatus(undefined), null);
});

test('the server auto-marking arrival moves the screen forward without a tap', () => {
  const { action } = reconcileActiveJob({ localStatus: 'travelling', row: { status: 'ARRIVED' }, verified: true, missesSoFar: 0 });
  assert.deepEqual(action, { kind: 'ADVANCE', status: 'arrived' });
});

test('the screen is never pushed backwards by a backend that is behind it', () => {
  const { action } = reconcileActiveJob({ localStatus: 'travelling', row: { status: 'ACCEPTED' }, verified: true, missesSoFar: 0 });
  assert.deepEqual(action, { kind: 'KEEP' });
  assert.deepEqual(reconcileActiveJob({ localStatus: 'arrived', row: { status: 'ARRIVED' }, verified: true, missesSoFar: 0 }).action, { kind: 'KEEP' });
});

test('a booking that left the partner\'s list is cleared only after two consecutive misses', () => {
  const first = reconcileActiveJob({ localStatus: 'travelling', row: undefined, verified: true, missesSoFar: 0 });
  assert.deepEqual(first.action, { kind: 'KEEP' });
  assert.equal(first.misses, 1);
  const second = reconcileActiveJob({ localStatus: 'travelling', row: undefined, verified: true, missesSoFar: first.misses });
  assert.deepEqual(second.action, { kind: 'CLEAR', reason: 'NOT_ASSIGNED' });
  assert.equal(MISSES_BEFORE_CLEAR, 2);
});

test('when the backend cannot be asked nothing changes and nothing is counted as a miss', () => {
  const r = reconcileActiveJob({ localStatus: 'travelling', row: undefined, verified: false, missesSoFar: 1 });
  assert.deepEqual(r.action, { kind: 'KEEP' });
  assert.equal(r.misses, 1);
});

test('completed and cancelled bookings clear the screen with the right reason; a sighting resets the miss count', () => {
  assert.deepEqual(reconcileActiveJob({ localStatus: 'started', row: { status: 'COMPLETED' }, verified: true, missesSoFar: 0 }).action, { kind: 'CLEAR', reason: 'COMPLETED' });
  assert.deepEqual(reconcileActiveJob({ localStatus: 'accepted', row: { status: 'CANCELLED' }, verified: true, missesSoFar: 0 }).action, { kind: 'CLEAR', reason: 'CANCELLED' });
  assert.equal(reconcileActiveJob({ localStatus: 'accepted', row: { status: 'ACCEPTED' }, verified: true, missesSoFar: 1 }).misses, 0);
});
