import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createDemoRiskAttestationReader } from './demoRiskAttestationReader.mjs';

const id='11111111-1111-4111-8111-111111111111',now=1800000000000;
const keys={apiKey:'fixture-key',secret:'fixture-secret'};
const p={symbol:'BTCUSDT',base:'BTC',quote:'USDT',quantity:'0.123456789012345678',costQuote:'99.000'};
const ledger=patch=>({accountId:id,mode:'SPOT_DEMO',status:'LEDGER_READY',at:now,
  researchOnly:true,executionAllowed:false,databaseEnabled:true,pending:false,
  maxDailyLoss:'100',dailyPnl:'0',positions:[p],...patch});
const rows=[{asset:'USDT',free:'900',locked:'0'},{asset:'BTC',free:p.quantity,locked:'0'}];
const response=balances=>({ok:true,json:async()=>({accountType:'SPOT',canTrade:true,balances})});
function fixture({patchBefore={},patchAfter={},balanceRows=rows,rotate=false,enabled=()=>true,clock=()=>now,fetcher}={}){
  const calls=[];let ledgers=0,credentials=0;
  const client={schema(schema){assert.equal(schema,'public');return{
    async rpc(name,params){calls.push('ledger');assert.equal(name,'binance_bot_research_account_ledger_snapshot');
      assert.deepEqual(params,{p_account:id});return{data:ledger(ledgers++===0?patchBefore:patchAfter),error:null};},
    from(name){assert.equal(name,'binance_bot_accounts');return{select(fields){assert.equal(fields,'id,connected,credentials');return this;},
      eq(k,v){assert.equal(k,'id');assert.equal(v,id);return this;},async maybeSingle(){
        calls.push('credentials');return{data:{id,connected:true,credentials:'fixture'},error:null};}};}
  };}};
  const reader=createDemoRiskAttestationReader({client,accountId:id,clock,enabled,
    vault:{open(accountId){assert.equal(accountId,id);return rotate&&credentials++>0?{...keys,secret:'rotated'}:keys;}},
    fetcher:async(url,opts)=>{calls.push('balance');const u=new URL(url);
      assert.equal(u.origin,'https://testnet.binance.vision');assert.equal(u.pathname,'/api/v3/account');
      assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.headers['X-MBX-APIKEY'],keys.apiKey);
      const query='timestamp='+u.searchParams.get('timestamp')+'&recvWindow=5000';
      assert.equal(u.searchParams.get('signature'),createHmac('sha256',keys.secret).update(query).digest('hex'));
      return fetcher?fetcher():response(balanceRows);
    }});
  return {reader,calls};
}

test('uses bounded signed GET and fresh ledger reread; returns exact non-permit candidate',async()=>{
  const f=fixture();const result=await f.reader.read();
  assert.deepEqual(f.calls,['ledger','credentials','balance','credentials','ledger']);
  assert.deepEqual(result,{status:'INVENTORY_MATCHED',accountId:id,observedAt:now,
    inventory:[{symbol:'BTCUSDT',quantity:p.quantity,costQuote:'99'}],researchOnly:true,
    complete:false,executionAllowed:false,persisted:false,exchangeEventVerified:false});
  assert.ok(!JSON.stringify(result).includes(keys.secret));
  assert.ok(Object.isFrozen(result.inventory[0]));
});
test('disabled and pending ledger block signed requests',async()=>{
  const a=fixture({enabled:()=>false});assert.equal((await a.reader.read()).status,'DISABLED');assert.deepEqual(a.calls,[]);
  const b=fixture({patchBefore:{pending:true}});assert.equal((await b.reader.read()).status,'ATTESTATION_UNAVAILABLE');
  assert.deepEqual(b.calls,['ledger']);
});
test('quantity mismatch denies before reread; no candidate leaks',async()=>{
  const f=fixture({balanceRows:[rows[0],{...rows[1],free:'0.1'}]});
  const result=await f.reader.read();assert.equal(result.status,'BALANCE_MISMATCH');
  assert.equal(result.inventory,undefined);assert.deepEqual(f.calls,['ledger','credentials','balance']);
});
test('credential rotation denies before second ledger snapshot',async()=>{
  const f=fixture({rotate:true});assert.equal((await f.reader.read()).status,'CREDENTIALS_CHANGED');
  assert.deepEqual(f.calls,['ledger','credentials','balance','credentials']);
});
test('changed ledger or pending reservation at second snapshot cannot attest',async()=>{
  for(const patchAfter of [{positions:[{...p,costQuote:'100'}]},{pending:true},{dailyPnl:'-1'},
    {databaseEnabled:false},{at:now-1}]){
    const result=await fixture({patchAfter}).reader.read();
    assert.notEqual(result.status,'INVENTORY_MATCHED');assert.equal(result.inventory,undefined);
  }
});
test('in-flight overlap and stop fail closed without another request',async()=>{
  let on=true,release;const f=fixture({enabled:()=>on,fetcher:()=>new Promise(r=>{release=r;})});
  const first=f.reader.read();
  while(!release)await new Promise(r=>setImmediate(r));
  assert.equal((await f.reader.read()).status,'BUSY');
  on=false;release(response(rows));
  assert.equal((await first).status,'DISABLED');
  assert.deepEqual(f.calls,['ledger','credentials','balance']);
});
test('stale round trip cannot return inventory and a rejected fetch can be retried manually',async()=>{
  let t=now;const f=fixture({clock:()=>t,fetcher:async()=>{t+=15001;return response(rows);}});
  assert.notEqual((await f.reader.read()).status,'INVENTORY_MATCHED');
  let n=0;const g=fixture({fetcher:async()=>{if(n++===0)throw Error('fixture-secret');return response(rows);}});
  const denied=await g.reader.read();assert.equal(denied.status,'ATTESTATION_UNAVAILABLE');
  assert.ok(!JSON.stringify(denied).includes('fixture-secret'));
  assert.equal((await g.reader.read()).status,'INVENTORY_MATCHED');
});
