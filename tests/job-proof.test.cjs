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

const { checkProofs, isRealProofUri, isDevTestProof, DEV_TEST_PROOF } = require('../src/services/jobProof.ts');

const photo = (n) => `file:///data/user/0/com.homeease.worker/cache/ImagePicker/${n}.jpg`;

test('only a photo the device produced counts as proof; a stock URL or nothing never does', () => {
  assert.equal(isRealProofUri(photo('a')), true);
  assert.equal(isRealProofUri('content://media/external/images/media/12'), true);
  assert.equal(isRealProofUri('https://images.unsplash.com/photo-1581578731548-c64695cc6952?w=400'), false);
  assert.equal(isRealProofUri(DEV_TEST_PROOF), false);
  assert.equal(isRealProofUri(null), false);
  assert.equal(isRealProofUri(''), false);
});

test('both photos are required and the message names what is missing', () => {
  assert.equal(checkProofs(null, null, false).ok, false);
  assert.match(checkProofs(null, null, false).message, /before and after photos/);
  assert.match(checkProofs(null, photo('a'), false).message, /before photo/);
  assert.match(checkProofs(photo('b'), null, false).message, /after photo/);
  assert.equal(checkProofs('https://images.unsplash.com/x.jpg', photo('a'), false).ok, false);
});

test('two real photos are accepted and both are uploaded', () => {
  const r = checkProofs(photo('b'), photo('a'), false);
  assert.equal(r.ok, true);
  assert.deepEqual(r.upload, { before: photo('b'), after: photo('a') });
});

test('the development test marker is refused in a production build', () => {
  assert.equal(isDevTestProof(DEV_TEST_PROOF), true);
  assert.equal(checkProofs(DEV_TEST_PROOF, DEV_TEST_PROOF, false).ok, false);
  assert.equal(checkProofs(photo('a'), DEV_TEST_PROOF, false).ok, false);
});

test('in a development build the marker is accepted but is never uploaded as evidence', () => {
  const r = checkProofs(DEV_TEST_PROOF, photo('a'), true);
  assert.equal(r.ok, true);
  assert.equal(r.upload.before, undefined);
  assert.equal(r.upload.after, photo('a'));
});
