import assert from 'node:assert/strict';
import {createDemoRefreshScheduledRuntime} from './demoRefreshScheduledRuntime.mjs';

export const SLOT=1800000000000;
export const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
export const safe={researchOnly:true,executionAllowed:false};
export const monitor=status=>({status,...safe,reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});
export const flush=async()=>{for(let i=0;i<3;i++)await new Promise(resolve=>setImmediate(resolve));};

export function monitorDeadlineFixture({observe,monitorTimeoutMs=12}={}){
 const env={SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true',
 SHADOW_BINANCE_SCHEDULE_ENABLED:'true',SHADOW_BINANCE_WORKER_SECRET:Buffer.alloc(32,7).toString('base64')};
 let observed=0,revoked=0,drained=0,primary=0;
 const hook={observe(time){assert.equal(time,SLOT);observed++;return observe(time);},
  revoke(){revoked++;},async drain(){drained++;},diagnostics(){return safe;}};
 const runtime={async refreshPolicy(){return {status:'READY',...safe};},
  async host(){primary++;return {status:200,body:{status:'RESEARCH_REPORT_READY',...safe}};},
  revokePolicy(){},async close(){}};
 const owner=createDemoRefreshScheduledRuntime({runtime,env,clock:()=>SLOT,enabled:()=>true,
  protectiveHook:hook,protectiveEnabled:()=>true,isolatedStaging:()=>true,
  monitorTimeoutMs,setTimer(){return {unref(){}};},clearTimer(){}});
 const request={method:'POST',authorization:`Bearer ${env.SHADOW_BINANCE_WORKER_SECRET}`,
  body:{mode:'SPOT_DEMO',scheduledTime:SLOT}};
 return {owner,request,get calls(){return {observed,revoked,drained,primary};}};
}
