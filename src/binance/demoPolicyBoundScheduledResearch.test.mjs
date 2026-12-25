import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoResearchPolicyGate } from './demoResearchPolicyGate.mjs';
import { createDemoPolicyBoundResearchHost } from './demoPolicyBoundResearchHost.mjs';
import { assembleDemoPolicyBoundScheduledResearch } from './demoPolicyBoundScheduledResearch.mjs';
import { NOW, controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const secret = Buffer.alloc(32, 23).toString('base64');
const env = () => ({ SHADOW_BINANCE_DEMO_ENABLED: 'true', SHADOW_BINANCE_WORKER_ENABLED: 'true',
  SHADOW_BINANCE_SCHEDULE_ENABLED: 'true', SHADOW_BINANCE_WORKER_SECRET: secret });
const req = (time = NOW) => ({ method: 'POST', authorization: 'Bearer ' + secret,
  body: { mode: 'SPOT_DEMO', scheduledTime: time } });
const safe = { status: 200, body: { status: 'RESEARCH_REPORT_READY',
  researchOnly: true, executionAllowed: false, mode: 'SPOT_DEMO' } };
const flush = () => new Promise(resolve => setImmediate(resolve));
const observation = at => ({selectedAccountId:id,databaseEnabled:true,pending:false,observedAt:at,
  policy:{accountId:id,controlsAt:at,revision:'offline-policy-v1',researchOnly:true,executionAllowed:false,
    batch:{symbols:['BTCUSDT'],interval:'5m',controls:{...controls},
      marketConfig:{maxAgeMs:15000,maxSpreadBps:10,trendGapPercent:.1,highAtrPercent:10},
      strategyConfig:{...strategyConfig}},riskConfig:{...riskConfig},protectivePlans:[{...protective}]}});

test('auth before gate, absent policy no host call, valid policy pins callbacks', async () => {
  const gate = createDemoResearchPolicyGate({ accountId:id, clock:()=>NOW });
  let calls = 0;
  const bound = createDemoPolicyBoundResearchHost({ gate, env:env(), clock:()=>NOW, host:async()=>{
    calls++;
    assert.equal(gate.accountEnabled({accountId:id}),true);
    assert.equal(gate.policyFor({accountId:id,nowMs:NOW}).accountId,id);
    return safe;
  } });
  assert.equal((await bound.handle({...req(),authorization:'bad'})).status,401);
  assert.equal((await bound.handle(req())).body.status,'DISABLED');
  assert.equal(calls,0);
  assert.equal(gate.publish(observation(NOW)),true);
  assert.equal((await bound.handle(req())).body.status,'RESEARCH_REPORT_READY');
  assert.equal(calls,1);
  assert.equal(gate.status().inFlight,false);
  await bound.close();
});

test('publication during a host call aborts old result and denies concurrent work',async()=>{
  let now=NOW, release;
  const gate=createDemoResearchPolicyGate({accountId:id,clock:()=>now});
  const bound=createDemoPolicyBoundResearchHost({gate,env:env(),clock:()=>now,
    host:()=>new Promise(resolve=>{release=resolve;})});
  gate.publish(observation(now));
  const first=bound.handle(req()); await flush();
  now++; gate.publish(observation(now));
  assert.equal(gate.accountEnabled({accountId:id}),false);
  assert.equal((await bound.handle(req(now))).status,409);
  release(safe);
  assert.equal((await first).body.status,'DISABLED');
  await bound.close();
});

test('real worker assembly refuses claim until fresh trusted policy is published',async()=>{
  let now=NOW, calls=0, timer;
  const runtime=assembleDemoPolicyBoundScheduledResearch({
    client:{schema(name){assert.equal(name,'public');return {async rpc(name,params){
      assert.equal(name,'binance_bot_claim_demo_tick');
      assert.deepEqual(params,{p_time:now}); calls++;
      return {data:false,error:null};
    }};}},vault:{open(){assert.fail('vault forbidden after denied claim');}},
    accountId:id,env:env(),clock:()=>now,fetcher:async()=>assert.fail('network forbidden'),
    setTimer(fn,ms){assert.equal(ms,300000);timer=fn;return 1;},clearTimer(){timer=undefined;}
  });
  assert.equal(runtime.scheduler.start(),true);
  try {
    now+=300000; timer(); await flush();
    assert.equal(calls,0);
    assert.equal(runtime.publishPolicy(observation(now)),true);
    now+=300000; timer(); await flush(); // expired snapshot; no claim
    assert.equal(calls,0);
    now+=300000; assert.equal(runtime.publishPolicy(observation(now)),true);
    timer(); await flush();
    assert.equal(calls,1);
    assert.equal(runtime.scheduler.status().lastStatus,'NOT_COMPLETED');
    runtime.revokePolicy(); now+=300000;
    assert.equal((await runtime.host(req(now))).body.status,'DISABLED');
    assert.equal(calls,1);
  } finally { await runtime.close(); }
  assert.equal(runtime.policyStatus().closed,true);
  assert.equal(runtime.scheduler.start(),false);
  assert.equal(runtime.publishPolicy(observation(now+1)),false);
});

test('closing the real worker drains an in-flight direct durable claim and stops downstream calls',async()=>{
  let release;
  const claim=new Promise(resolve=>{release=resolve;});
  let calls=0;
  const runtime=assembleDemoPolicyBoundScheduledResearch({
    client:{schema(){return {async rpc(name){assert.equal(name,'binance_bot_claim_demo_tick');calls++;return claim;}};}},
    vault:{open(){assert.fail('vault forbidden after close');}},accountId:id,env:env(),clock:()=>NOW,
    fetcher:async()=>assert.fail('network forbidden')
  });
  runtime.publishPolicy(observation(NOW));
  const first=runtime.host(req()); await flush();
  assert.equal(calls,1);
  const closing=runtime.close();
  assert.equal(runtime.close(),closing);
  let drained=false;closing.then(()=>{drained=true;});
  await flush();
  assert.equal(drained,false);
  assert.equal((await runtime.host(req())).body.status,'DISABLED');
  release({data:true,error:null}); await closing;
  assert.equal((await first).body.status,'DISABLED');
  assert.equal(drained,true);
  assert.equal(calls,1);
});

function fullFixture({ revokeDuringBalance = false } = {}) {
  let now = NOW, runtime;
  const calls = [];
  const client = { schema(schema) {
    assert.equal(schema, 'public');
    return {
      async rpc(name, params) {
        calls.push(name);
        if (name === 'binance_bot_claim_demo_tick') {
          assert.deepEqual(params, { p_time: now });
          return { data: true, error: null };
        }
        assert.equal(name, 'binance_bot_research_account_ledger_snapshot');
        assert.deepEqual(params, { p_account: id });
        return { data: { accountId: id, mode: 'SPOT_DEMO', status: 'LEDGER_READY',
          at: now, researchOnly: true, executionAllowed: false, databaseEnabled: true,
          pending: false, maxDailyLoss: '100', dailyPnl: '0', positions: [] }, error: null };
      },
      from(name) {
        assert.equal(name, 'binance_bot_accounts');
        return { select() { return this; }, eq(k,v) {
          assert.equal(k,'id'); assert.equal(v,id); return this;
        }, async maybeSingle() {
          calls.push('credentials');
          return { data: { id, connected: true, credentials: 'offline-fixture' }, error: null };
        } };
      }
    };
  } };
  const vault = { open(accountId) {
    assert.equal(accountId,id); calls.push('vault');
    return { apiKey: 'offline-key', secret: 'offline-secret' };
  } };
  // Return the same HTTP status metadata as a real successful fetch Response.
  const response = value => ({ ok:true, status:200, json:async()=>value });
  const fetcher = async (url, opts) => {
    const u = new URL(url);
    assert.equal(u.origin,'https://testnet.binance.vision');
    assert.equal(opts.method,'GET'); assert.equal(opts.redirect,'error');
    calls.push(u.pathname);
    if (u.pathname==='/api/v3/account') {
      if (revokeDuringBalance) runtime.revokePolicy();
      return response({accountType:'SPOT',canTrade:true,balances:[{asset:'USDT',free:'1000',locked:'0'}]});
    }
    assert.equal(u.searchParams.get('symbol'),'BTCUSDT');
    if (u.pathname==='/api/v3/klines') {
      return response(Array.from({length:60},(_,i)=>{
        const close=100-(59-i)*.15+(i%2?0:-.45), end=now-1-(59-i)*300000;
        return [end-300000+1,(close-.02).toFixed(4),(close+.1).toFixed(4),
          (close-.1).toFixed(4),close.toFixed(4),i===59?'200':'100',end];
      }));
    }
    assert.equal(u.pathname,'/api/v3/ticker/bookTicker');
    return response({symbol:'BTCUSDT',bidPrice:'99.99',askPrice:'100.00'});
  };
  runtime=assembleDemoPolicyBoundScheduledResearch({client,vault,accountId:id,env:env(),clock:()=>now,fetcher});
  return {runtime,calls,now};
}

test('real bound worker scans with one claim, one ledger read and explicit fresh policy',async()=>{
  const {runtime,calls,now}=fullFixture();
  try {
    assert.equal(runtime.publishPolicy(observation(now)),true);
    const result=await runtime.host(req(now));
    assert.deepEqual(result,safe);
    assert.deepEqual(calls,['binance_bot_claim_demo_tick','binance_bot_research_account_ledger_snapshot',
      'credentials','vault','/api/v3/account','/api/v3/klines','/api/v3/ticker/bookTicker']);
    assert.equal(runtime.policyStatus().inFlight,false);
  } finally { await runtime.close(); }
});

test('revocation inside real signed balance read suppresses report and all later market requests',async()=>{
  const {runtime,calls,now}=fullFixture({revokeDuringBalance:true});
  try {
    runtime.publishPolicy(observation(now));
    const result=await runtime.host(req(now));
    assert.equal(result.body.status,'DISABLED');
    assert.equal(result.body.executionAllowed,false);
    assert.deepEqual(calls,['binance_bot_claim_demo_tick','binance_bot_research_account_ledger_snapshot',
      'credentials','vault','/api/v3/account']);
  } finally { await runtime.close(); }
});
