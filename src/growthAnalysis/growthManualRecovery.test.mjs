import test from 'node:test'
import assert from 'node:assert/strict'
import {createRecoveryCheckpoint,recoverGrowthToday} from './growthManualRecovery.js'
const clock=()=>Date.parse('2026-12-27T13:00:00Z'),day='2026-12-27'
test('claim uses dedicated RPC and finish uses original token',async()=>{
 const calls=[];const db={rpc:async(name,args)=>{calls.push({name,args});return {data:true}}}
 const cp=createRecoveryCheckpoint({db,clock});const token=await cp.claim(day);await cp.finish(day,token,'partial');assert.equal(calls[0].name,'recover_shadow_growth_job_v1');assert.equal(calls[1].args.p_token,token)
})
test('denied claim returns null',async()=>{assert.equal(await createRecoveryCheckpoint({db:{rpc:async()=>({data:false})},clock}).claim(day),null)})
test('wrong date blocked before IO',async()=>{assert.throws(()=>createRecoveryCheckpoint({db:{rpc(){throw Error('unexpected')}},clock}).claim('2026-12-26'),/INVALID_GROWTH_RECOVERY_DAY/)})
test('AI or cleanup must explicitly be disabled',async()=>{await assert.rejects(recoverGrowthToday({day,clock,env:{}}),/REQUIRES_DISABLED/)})
test('invalid RPC result fails closed',async()=>{await assert.rejects(createRecoveryCheckpoint({db:{rpc:async()=>({data:'true'})},clock}).claim(day),/GROWTH_INVALID_CHECKPOINT/)})
