import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoTradingPolicy} from './demoTradingPolicy.mjs';

const accountId = '12345678-1234-1234-1234-123456789abc';
const config = {accountId, symbols:['BTCUSDT','ETHUSDT'], maxOrderQuote:'60', maxExposureQuote:'100'};

test('policy is disabled by default and remains account-scoped', async () => {
  const policyFor = createDemoTradingPolicy(config);
  assert.deepEqual(await policyFor(accountId), {
    enabled:false, symbols:['BTCUSDT','ETHUSDT'],
    maxOrderQuote:'60', maxExposureQuote:'100'
  });
  await assert.rejects(policyFor('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), /ACCOUNT_MISMATCH/);
});

test('enabled requires an explicit runtime callback and is evaluated on each read', async () => {
  let enabled = false;
  const policyFor = createDemoTradingPolicy({...config, enabled:() => enabled});
  assert.equal((await policyFor(accountId)).enabled, false);
  enabled = true;
  assert.equal((await policyFor(accountId)).enabled, true);
  enabled = false;
  assert.equal((await policyFor(accountId)).enabled, false);
});

test('policy disallows invalid symbols, duplicate symbols, unsafe limits and invalid accounts', () => {
  for (const patch of [
    {accountId:'no'}, {symbols:[]}, {symbols:['BTCUSDT','BTCUSDT']},
    {symbols:['BTCBUSD']}, {symbols:Array(21).fill('BTCUSDT')},
    {maxOrderQuote:'0'}, {maxOrderQuote:'1001'},
    {maxExposureQuote:'10001'}, {maxExposureQuote:'50'},
    {maxOrderQuote:'1e9'}, {enabled:true}
  ]) assert.throws(() => createDemoTradingPolicy({...config,...patch}), /INVALID_DEMO_POLICY/);
});

test('returned policy and allowlist are immutable', async () => {
  const p = await createDemoTradingPolicy(config)(accountId);
  assert.ok(Object.isFrozen(p));
  assert.ok(Object.isFrozen(p.symbols));
  assert.throws(() => p.symbols.push('XRPUSDT'), TypeError);
});

test('explicit portfolio limit is preserved for both risk review stages', async () => {
  const policyFor = createDemoTradingPolicy({
    ...config, maxPortfolioQuote:'250', enabled:()=>true
  });
  const policy = await policyFor(accountId);
  assert.equal(policy.maxPortfolioQuote, '250');
  assert.equal(policy.enabled, true);
  assert.ok(Object.isFrozen(policy));
});

test('explicit portfolio limit must be a valid decimal within technical ceilings', () => {
  for (const maxPortfolioQuote of ['0','99.9999999999999999','10000.0000000000000001','1e3',null,250]) {
    assert.throws(() => createDemoTradingPolicy({...config,maxPortfolioQuote}), /INVALID_DEMO_POLICY/);
  }
  assert.doesNotThrow(() => createDemoTradingPolicy({...config,maxPortfolioQuote:'100'}));
});
