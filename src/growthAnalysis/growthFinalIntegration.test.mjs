import test from 'node:test';import assert from 'node:assert/strict';import {createGrowthDailyJob} from './growthDailyJob.service.js';
test('claimed daily job integrates memory, AI and cleanup; restart skips',async()=>{
 const calls=[];let claimed=false;const clock=()=>Date.parse('2026-12-27T02:00:00Z');
 const services={checkpoint:{async claim(){calls.push('claim');if(claimed)return null;claimed=true;return 'token'},async finish(d,t,s){calls.push('finish:'+s)}},snapshots:{async capture(date){calls.push('snapshot');return {status:'persisted',snapshot:{date}}}},reports:{async report(period,end){return {period,end,status:'observed',diagnosis:{issues:[{}]}}}},memory:{async observe(){calls.push('memory');return 1}},aiRuntime:{async run(){calls.push('ai');return {status:'completed'}}},cleanup:{async runDaily(){calls.push('cleanup');return {status:'completed'}}},storageCleanup:{async runDaily(){calls.push('storage');return {status:'completed'}}}};
 const options={db:{},clock,services,retentionEnabled:false,cleanupEnabled:true,env:{SHADOW_GROWTH_AI_ENABLED:'true'},logger:{info(){},error(){}}};
 assert.equal((await createGrowthDailyJob(options).runDue()).status,'observed');assert.equal((await createGrowthDailyJob(options).runDue()).status,'already_claimed');assert.deepEqual(calls,['claim','snapshot','memory','ai','cleanup','storage','finish:observed','claim']);
});
