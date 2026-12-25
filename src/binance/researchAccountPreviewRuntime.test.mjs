import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeResearchPreviewPolicy, sameResearchPreviewPolicy } from './researchPreviewPolicy.mjs';
import { createResearchAccountScopeReader } from './researchAccountScopeReader.mjs';
import { createResearchAccountPreviewRuntime } from './researchAccountPreviewRuntime.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';

const id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
const symbol='BTCUSDT',interval='5m',step=300000;
const marketConfig={maxAgeMs:15000,maxSpreadBps:10,trendGapPercent:0.1,highAtrPercent:10};
const policy=(at=NOW)=>({accountId:id,controlsAt:at,revision:'offline-fixture-v1',researchOnly:true,executionAllowed:false,
  batch:{symbols:[symbol],interval,controls:{...controls},marketConfig:{...marketConfig},strategyConfig:{...strategyConfig}},
  riskConfig:{...riskConfig},protectivePlans:[{...protective}]});
const evidence=()=>({status:'ACCOUNT_EVIDENCE_READY',accountId:id,account:{...account,accountId:id},
  controlsAt:NOW,databaseEnabled:true,pending:false,dailyLossBasis:'UTC_REALIZED_NET_BOT_LEDGER',
  exchangeEventVerified:false,researchOnly:true,executionAllowed:false});
const validate=p=>normalizeResearchPreviewPolicy({expectedAccountId:id,policy:p,nowMs:NOW});
const response=value=>({
  ok:true,
  status:200,
  json:async()=>value
});
function rows(){
  return Array.from({length:60},(_,i)=>{
    const close=100-(59-i)*.15+(i%2?0:-.45), end=NOW-1-(59-i)*step;
    return [end-step+1,(close-.02).toFixed(4),(close+.1).toFixed(4),(close-.1).toFixed(4),close.toFixed(4),i===59?'200':'100',end];
  });
}
function fixture(options={}){
  let current=policy(), on=true, now=NOW, claims=0;
  const calls=[];
  const client={schema(schema){
    assert.equal(schema,'public');
    return {
      async rpc(name,params){
        if(name==='binance_bot_claim_demo_tick'){
          calls.push('claim');assert.deepEqual(params,{p_time:NOW});claims++;
          return {data:options.claimAllowed!==false&&claims===1,error:null};
        }
        calls.push('ledger');assert.equal(name,'binance_bot_research_account_ledger_snapshot');
        assert.deepEqual(params,{p_account:id});
        return {data:{accountId:id,mode:'SPOT_DEMO',status:'LEDGER_READY',at:now,
          researchOnly:true,executionAllowed:false,databaseEnabled:true,pending:false,
          maxDailyLoss:'100',dailyPnl:'0',positions:[]},error:null};
      },
      from(name){assert.equal(name,'binance_bot_accounts');return{select(){return this;},eq(key,value){
        assert.equal(key,'id');assert.equal(value,id);return this;},
        async maybeSingle(){calls.push('credentials');return {data:{id,connected:true,credentials:'offline-cipher'},error:null};}};}
    };
  }};
  const runtime=createResearchAccountPreviewRuntime({client,vault:{open(accountId){
    assert.equal(accountId,id);calls.push('vault');return {apiKey:'offline-key',secret:'offline-secret'};
  }},accountId:id,clock:()=>now,
    enabled:({accountId})=>{assert.equal(accountId,id);return on;},
    policyFor:({accountId})=>{assert.equal(accountId,id);calls.push('policy');return current;},
    fetcher:async(url,opts)=>{
      const u=new URL(url);assert.equal(u.origin,'https://testnet.binance.vision');
      assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');
      if(u.pathname==='/api/v3/account'){
        calls.push('balance');
        if(options.onBalance)options.onBalance({stop:()=>{on=false;},change:()=>{current={...current,revision:'v2'};},expire:()=>{now+=15001;}});
        return response({accountType:'SPOT',canTrade:true,balances:[{asset:'USDT',free:'1000',locked:'0'}]});
      }
      assert.equal(u.searchParams.get('symbol'),symbol);
      if(u.pathname==='/api/v3/klines'){calls.push('candles');return response(rows());}
      assert.equal(u.pathname,'/api/v3/ticker/bookTicker');calls.push('quote');
      return response({symbol,bidPrice:'99.99',askPrice:options.ask??'100.00'});
    },...options.dependencies});
  return {runtime,calls,stop:()=>{on=false;},setPolicy:p=>{current=p;}};
}

test('policy is explicit, account-bound, immutable and rejects bad geometry',()=>{
  const original=policy(), p=validate(original);
  assert.ok(Object.isFrozen(p.batch.symbols)&&Object.isFrozen(p.protectivePlans[0]));
  original.batch.symbols.push('ETHUSDT'); original.protectivePlans[0].entryPrice='1';
  assert.deepEqual(p.batch.symbols,[symbol]);assert.equal(p.protectivePlans[0].entryPrice,'100');
  for(const patch of [
    {accountId:other},{controlsAt:NOW-15001},{executionAllowed:true},{revision:undefined},
    {riskConfig:{...riskConfig,maxLossFraction:undefined}},
    {protectivePlans:[{...protective,stopPrice:'101'}]},
    {batch:{...policy().batch,controls:{...controls,manualStop:true}}}
  ])assert.throws(()=>validate({...policy(),...patch}));
});

test('stable revision is not enough when actual settings change',()=>{
  const a=validate(policy()), changed=policy();
  changed.protectivePlans[0].feeBps++;
  assert.equal(sameResearchPreviewPolicy(a,validate(changed)),false);
  assert.equal(sameResearchPreviewPolicy(a,validate(policy(NOW-1))),true);
});

test('wrong or asynchronous policy prevents account reads',async()=>{
  let reads=0;
  for(const policyFor of [()=>({...policy(),accountId:other}),()=>Promise.reject(Error('offline'))]){
    const read=createResearchAccountScopeReader({accountId:id,enabled:()=>true,clock:()=>NOW,policyFor,
      evidenceReader:{async read(){reads++;return evidence();}}});
    await assert.rejects(read({accountId:id}),/RESEARCH_SCOPE_UNAVAILABLE/);
  }
  assert.equal(reads,0);
});

test('scope combines oldest control timestamp with unchanged trusted policy',async()=>{
  const read=createResearchAccountScopeReader({accountId:id,enabled:()=>true,clock:()=>NOW,
    policyFor:()=>policy(NOW-1),evidenceReader:{async read(){return {...evidence(),controlsAt:NOW-3};}}});
  const result=await read({accountId:id});
  assert.equal(result.controlsAt,NOW-3);assert.equal(result.account.accountId,id);
  assert.equal(result.batch.controls.manualStop,false);
});

test('end-to-end existing durable claim, ledger, vault, signed balance and scanner',async()=>{
  const f=fixture();
  const result=await f.runtime.tick(NOW);
  assert.equal(result.status,'RESEARCH_REPORT_READY');
  assert.deepEqual(result.items,[{symbol,status:'RESEARCH_CANDIDATE',reason:'RESEARCH_ONLY',researchOnly:true,executionAllowed:false}]);
  assert.equal(result.executionAllowed,false);
  assert.deepEqual(
  Object.keys(f.runtime),
  ['tick','diagnostics']
);
  assert.deepEqual(f.calls,['claim','policy','ledger','credentials','vault','balance','policy','candles','quote']);
  assert.equal((await f.runtime.tick(NOW)).status,'THROTTLED');
  assert.equal(f.calls.filter(x=>x==='balance').length,1);
});

test('default off and unsuccessful durable claim never touch provider or market',async()=>{
  const a=fixture({dependencies:{enabled:undefined}});
  assert.equal((await a.runtime.tick(NOW)).status,'DISABLED');assert.deepEqual(a.calls,[]);
  const b=fixture({claimAllowed:false});
  assert.equal((await b.runtime.tick(NOW)).status,'THROTTLED');assert.deepEqual(b.calls,['claim']);
});

test('invalid policy blocks before ledger or credentials',async()=>{
  const f=fixture();
  const p=policy();p.batch.controls.accountSwitchPending=true;f.setPolicy(p);
  assert.equal((await f.runtime.tick(NOW)).status,'PREVIEW_FAILED');
  assert.deepEqual(f.calls,['claim','policy']);
});

test('policy change or stale observation during balance request prevents market scan',async()=>{
  for(const onBalance of [x=>x.change(),x=>x.expire()]){
    const f=fixture({onBalance});
    const result=await f.runtime.tick(NOW);
    assert.notEqual(result.status,'RESEARCH_REPORT_READY');
    assert.equal(result.executionAllowed,false);
    assert.ok(!f.calls.includes('candles'));assert.ok(!f.calls.includes('quote'));
  }
});

test('stop during balance returns no research report or candle request',async()=>{
  const f=fixture({onBalance:x=>x.stop()});
  const result=await f.runtime.tick(NOW);
  assert.notEqual(result.status,'RESEARCH_REPORT_READY');
  assert.equal(result.executionAllowed,false);
  assert.ok(!f.calls.includes('candles'));
});

test('a moved ask remains WAIT; no invented replacement stop or target',async()=>{
  const f=fixture({ask:'100.01'});
  const result=await f.runtime.tick(NOW);
  assert.equal(result.status,'RESEARCH_REPORT_READY');
  assert.equal(result.items[0].status,'WAIT');
  assert.equal(result.executionAllowed,false);
});

test('SQL verification script is read-only and checks role privileges and null-scope isolation',()=>{
  const sql=readFileSync(new URL('../../sql/20261225_verify_binance_research_account_ledger_snapshot.sql',import.meta.url),'utf8');
  assert.match(sql,/BEGIN READ ONLY/);assert.match(sql,/ROLLBACK;/);
  for(const role of ['anon','authenticated','service_role'])assert.ok(sql.includes("'"+role+"'"));
  assert.match(sql,/NULL::uuid/);assert.match(sql,/INVALID_SCOPE_PROBE_FAILED/);
  assert.doesNotMatch(sql,/\b(?:INSERT INTO|UPDATE public\.|DELETE FROM|CREATE TABLE|GRANT EXECUTE)\b/i);
});
