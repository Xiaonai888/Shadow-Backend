import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAttestationInventory,sameAttestationInventory } from './demoRiskAttestationInventory.mjs';
import { assertAttestationBalance } from './demoRiskAttestationBalance.mjs';

const id='11111111-1111-4111-8111-111111111111',now=1800000000000;
const btc={symbol:'BTCUSDT',base:'BTC',quote:'USDT',quantity:'0.123456789012345678',costQuote:'100.100'};
const eth={symbol:'ETHUSDT',base:'ETH',quote:'USDT',quantity:'2',costQuote:'50'};
const ledger=(patch={})=>({accountId:id,mode:'SPOT_DEMO',status:'LEDGER_READY',at:now,
  researchOnly:true,executionAllowed:false,databaseEnabled:true,pending:false,
  maxDailyLoss:'100',dailyPnl:'-1',positions:[btc,eth],...patch});
const snapshot=(patch={})=>normalizeAttestationInventory({accountId:id,ledger:ledger(patch),nowMs:now});
const rows=[{asset:'USDT',free:'900',locked:'0'},{asset:'BTC',free:btc.quantity,locked:'0'},
  {asset:'ETH',free:'2.000',locked:'0'}];
const balance=(balances=rows,patch={})=>({at:now,researchOnly:true,executionAllowed:false,balances,...patch});

test('canonical exact decimals, ordering and immutability',()=>{
  const a=snapshot({positions:[eth,btc]}), b=snapshot({positions:[{...btc,costQuote:'100.1'},eth]});
  assert.equal(a.inventory[0].quantity,btc.quantity);
  assert.equal(a.inventory[0].costQuote,'100.1');
  assert.equal(sameAttestationInventory(a,b),true);
  assert.ok(Object.isFrozen(a.inventory)&&Object.isFrozen(a.inventory[0]));
});
test('changed quantity, cost, controls or time fail the second-read comparison',()=>{
  const a=snapshot();
  for(const patch of [{positions:[{...btc,quantity:'1'},eth]},{positions:[{...btc,costQuote:'100.2'},eth]},
    {dailyPnl:'-2'},{maxDailyLoss:'99'},{positions:[btc]},{at:now-1}])
    assert.equal(sameAttestationInventory(a,snapshot(patch)),false);
});
test('blocked, stale, unsupported, duplicate or invalid ledger rejects',()=>{
  for(const patch of [{pending:true},{databaseEnabled:false},{at:now-15001},{at:now+1},
    {positions:[btc,btc]},{positions:[{...btc,quantity:'0'}]},{positions:[{...btc,costQuote:'-1'}]},
    {positions:[{...btc,quote:'USDC'}]},{dailyPnl:'-100'},{accountId:'22222222-2222-4222-8222-222222222222'}])
    assert.throws(()=>snapshot(patch));
});
test('signed balance exact comparison accepts matched and cash-only inventory',()=>{
  assert.doesNotThrow(()=>assertAttestationBalance(snapshot().inventory,balance(),now));
  assert.doesNotThrow(()=>assertAttestationBalance([],balance([rows[0]]),now));
});
test('rejects unknown nonzero, missing, locked, duplicate, and quantity differences of one atomic unit',()=>{
  for(const list of [[...rows,{asset:'BNB',free:'1',locked:'0'}],rows.slice(0,2),rows.slice(1),
    [{...rows[0],locked:'0.000000000000000001'},...rows.slice(1)],
    [...rows,{...rows[1]}],[rows[0],{...rows[1],free:'0.123456789012345679'},rows[2]],
    [rows[0],{...rows[1],free:0.123},rows[2]]])
    assert.throws(()=>assertAttestationBalance(snapshot().inventory,balance(list),now));
});
test('rejects stale, future and execution-enabled balance evidence',()=>{
  for(const patch of [{at:now-15001},{at:now+1},{executionAllowed:true},{researchOnly:false}])
    assert.throws(()=>assertAttestationBalance(snapshot().inventory,balance(rows,patch),now));
});
