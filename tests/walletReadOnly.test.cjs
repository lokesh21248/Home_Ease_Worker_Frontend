// The app CI uses TypeScript's transpiler; Node 24 can also strip types directly.
if (!process.features.typescript) {
  const fs = require('node:fs');
  const ts = require('typescript');
  require.extensions['.ts'] = (module, filename) => {
    const source = fs.readFileSync(filename, 'utf8');
    const output = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      fileName: filename,
    });
    module._compile(output.outputText, filename);
  };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWalletSnapshot, disabledWithdrawal } = require('../src/services/walletReadOnly.ts');
const ok = data => ({status:'SUCCESS', data});
const summary = {currency:'INR',availableBalance:'125.50',pendingEarnings:24,withdrawnAmount:0};
const row = {id:'payout-1',title:'Bank transfer',amount:10,type:'payout',status:'INITIATED'};
test('server wallet amounts are parsed',()=>assert.equal(parseWalletSnapshot(ok(summary),ok([])).availableBalance,125.5));
test('pending payout is not success',()=>assert.equal(parseWalletSnapshot(ok(summary),ok([row])).transactions[0].status,'INITIATED'));
test('unknown status is not success',()=>assert.equal(parseWalletSnapshot(ok(summary),ok([{...row,status:'PAID'}])).transactions[0].status,'UNKNOWN'));
test('bad currency rejected',()=>assert.throws(()=>parseWalletSnapshot(ok({...summary,currency:'USD'}),ok([]))));
test('bad amount rejected',()=>assert.throws(()=>parseWalletSnapshot(ok({...summary,availableBalance:null}),ok([]))));
test('bad response cannot look empty',()=>assert.throws(()=>parseWalletSnapshot({status:'ERROR'},ok([]))));
test('duplicate transaction IDs rejected',()=>assert.throws(()=>parseWalletSnapshot(ok(summary),ok([row,row]))));
test('withdrawals fail closed',()=>assert.equal(disabledWithdrawal(100).success,false));
