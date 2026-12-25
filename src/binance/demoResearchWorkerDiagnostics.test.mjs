import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoResearchWorkerHost} from './demoResearchWorkerHost.mjs';
const now=1700000000000, secret=Buffer.alloc(32,7).toString('base64');
const req={method:'POST',authorization:`Bearer ${secret}`,body:{mode:'SPOT_DEMO',scheduledTime:now}};
const safe=status=>({status,researchOnly:true,executionAllowed:false});
const ready=items=>({...safe('DIAGNOSTICS_READY'),items});
function setup({diagnostics=()=>ready([{status:'ACCESS_BLOCKED',symbol:'BTCUSDT',secret:'private'}]),tick=async()=>safe('RESEARCH_REPORT_READY'),flag='true'}={}){
 const env={SHADOW_BINANCE_WORKER_SECRET:secret,SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true',SHADOW_BINANCE_WORKER_DIAGNOSTICS:flag};
 return {env,host:createDemoResearchWorkerHost({runtime:{tick,diagnostics},env,clock:()=>now})};
}
test('only aggregate diagnostics leave host',async()=>{const {host}=setup();const r=await host(req);assert.deepEqual(r.body.diagnostics,{observed:1,counts:{ACCESS_BLOCKED:1}});assert.equal(r.body.executionAllowed,false);assert.doesNotMatch(JSON.stringify(r),/BTCUSDT|private/);});
test('flag off never reads diagnostics',async()=>{let calls=0;const {host}=setup({flag:'false',diagnostics:()=>{calls++;}});assert.equal((await host(req)).body.diagnostics,undefined);assert.equal(calls,0);});
test('unauthorized never reads runtime',async()=>{let calls=0;const {host}=setup({tick:()=>{calls++;},diagnostics:()=>{calls++;}});assert.equal((await host({...req,authorization:''})).status,401);assert.equal(calls,0);});
test('invalid or oversized diagnostics omitted',async()=>{for(const d of [ready([{status:'__proto__'}]),ready(Array.from({length:21},()=>({status:'RATE_LIMITED'}))),{...ready([]),executionAllowed:true},null]){const {host}=setup({diagnostics:()=>d});const r=await host(req);assert.equal(r.body.status,'RESEARCH_REPORT_READY');assert.equal(r.body.diagnostics,undefined);}});
test('failed tick cannot expose stale diagnostics',async()=>{let calls=0;const {host}=setup({tick:async()=>safe('CLAIM_DENIED'),diagnostics:()=>{calls++;}});assert.equal((await host(req)).status,409);assert.equal(calls,0);});
test('diagnostic reader exception does not break preview',async()=>{const {host}=setup({diagnostics:()=>{throw Error('private');}});const r=await host(req);assert.equal(r.status,200);assert.equal(r.body.diagnostics,undefined);});
test('stop during diagnostic read suppresses output',async()=>{const {host,env}=setup({diagnostics:()=>{env.SHADOW_BINANCE_DEMO_ENABLED='false';return ready([]);}});assert.equal((await host(req)).body.status,'DISABLED');});
test('counts multiple observations without additional tick',async()=>{let calls=0;const {host}=setup({tick:async()=>{calls++;return safe('RESEARCH_REPORT_READY');},diagnostics:()=>ready([{status:'RATE_LIMITED'},{status:'RATE_LIMITED'},{status:'NETWORK_UNAVAILABLE'}])});assert.deepEqual((await host(req)).body.diagnostics,{observed:3,counts:{RATE_LIMITED:2,NETWORK_UNAVAILABLE:1}});assert.equal(calls,1);});
