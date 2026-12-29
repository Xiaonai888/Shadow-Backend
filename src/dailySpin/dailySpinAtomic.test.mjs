import test from 'node:test'
import assert from 'node:assert/strict'
import {createDailySpinAtomicService} from './dailySpinAtomic.service.js'
const id='12345678-1234-4234-8234-123456789abc'
test('status uses one RPC and authenticated user id',async()=>{
 let calls=0;const service=createDailySpinAtomicService({rpc:async(name,args)=>{calls++;assert.equal(name,'daily_spin_status_v1');assert.deepEqual(args,{p_user_id:id});return {data:{available_spins:1}}}})
 assert.equal((await service.status(id)).available_spins,1);assert.equal(calls,1)
})
test('disabled claim never calls database',async()=>{
 const service=createDailySpinAtomicService({rpc:async()=>assert.fail('unexpected RPC')});await assert.rejects(service.claim(id,id),/DISABLED/)
})
test('invalid identity rejected',async()=>{
 const service=createDailySpinAtomicService({rpc:async()=>assert.fail('unexpected RPC')});await assert.rejects(service.status('bad'),/INVALID_USER_ID/)
})
test('database errors propagate',async()=>{
 const service=createDailySpinAtomicService({rpc:async()=>({error:new Error('db unavailable')})});await assert.rejects(service.status(id),/db unavailable/)
})
