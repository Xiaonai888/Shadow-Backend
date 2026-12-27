import test from 'node:test'
import assert from 'node:assert/strict'
import {createGrowthRuntimeHealth} from './growthRuntimeHealth.js'
const clock=()=>Date.parse('2026-12-27T02:00:00Z')
function makeDB({job_day='2026-12-27',job_status='observed',ai_day='2026-12-26',ai_status='completed',error=false,hang=false,bad=false}={}){
 const calls=[]
 const db={rpc(name){
   calls.push(name)
   if(hang)return new Promise(()=>{})
   if(error)return Promise.resolve({error:{message:'private token'}})
   if(bad)return Promise.resolve({data:{}})
   return Promise.resolve({data:{job_day,job_status,ai_day,ai_status},error:null})
 }}
 return {db,calls}
}
function integration({job=true,api=true,last=null}={}){
 return {status:()=>({job_enabled:job,api_enabled:api,daily:last})}
}
test('disabled job performs zero DB requests',async()=>{
 const {db,calls}=makeDB()
 const result=await createGrowthRuntimeHealth({integration:integration({job:false}),db,clock}).inspect()
 assert.equal(result.status,'disabled');assert.equal(calls.length,0)
})
test('observed checkpoint: one sanitized RPC with no AI enabled',async()=>{
 const {db,calls}=makeDB()
 const result=await createGrowthRuntimeHealth({integration:integration(),db,clock,env:{}}).inspect()
 assert.equal(result.status,'observed');assert.equal(result.daily,'observed');assert.equal(result.ai,'disabled')
 assert.deepEqual(calls,['read_shadow_growth_runtime_health_v1'])
 assert.equal(JSON.stringify(result).includes('token'),false)
})
test('AI enabled reuses same single read',async()=>{
 const {db,calls}=makeDB()
 const result=await createGrowthRuntimeHealth({integration:integration(),db,clock,env:{SHADOW_GROWTH_AI_ENABLED:'true'}}).inspect()
 assert.equal(result.ai,'completed');assert.equal(result.status,'observed')
 assert.deepEqual(calls,['read_shadow_growth_runtime_health_v1'])
})
test('restart without in-memory result uses durable RPC status',async()=>{
 const {db}=makeDB()
 assert.equal((await createGrowthRuntimeHealth({integration:integration({last:null}),db,clock}).inspect()).status,'observed')
})
test('no saved run cannot be presented as healthy',async()=>{
 const {db}=makeDB({job_day:null,job_status:null})
 const r=await createGrowthRuntimeHealth({integration:integration(),db,clock}).inspect()
 assert.equal(r.status,'unverified');assert.equal(r.daily,'not_recorded')
})
test('partial and failures are attention required',async()=>{
 const {db}=makeDB({job_status:'partial',ai_status:'failed'})
 const r=await createGrowthRuntimeHealth({integration:integration(),db,clock,env:{SHADOW_GROWTH_AI_ENABLED:'true'}}).inspect()
 assert.equal(r.status,'attention_required');assert(r.issues.includes('daily_partial'));assert(r.issues.includes('ai_failed'))
})
test('DB errors sanitized and fail closed',async()=>{
 const {db}=makeDB({error:true})
 const r=await createGrowthRuntimeHealth({integration:integration(),db,clock}).inspect()
 assert.deepEqual(r.issues,['GROWTH_HEALTH_DB_FAILED']);assert.doesNotMatch(JSON.stringify(r),/private/)
})
test('malformed RPC response fails closed',async()=>{
 const {db}=makeDB({bad:true})
 const r=await createGrowthRuntimeHealth({integration:integration(),db,clock}).inspect()
 assert.deepEqual(r.issues,['GROWTH_HEALTH_INVALID_RESPONSE'])
})
test('hanging read times out without automatic retry',async()=>{
 const {db,calls}=makeDB({hang:true})
 const r=await createGrowthRuntimeHealth({integration:integration(),db,clock,timeoutMs:100}).inspect()
 assert.equal(r.status,'unverified');assert.deepEqual(r.issues,['GROWTH_HEALTH_TIMEOUT'])
 assert.equal(calls.length,1)
})
test('invalid dependencies and timeout fail early',()=>{
 assert.throws(()=>createGrowthRuntimeHealth({}),/GROWTH_HEALTH_DEPENDENCIES_REQUIRED/)
 assert.throws(()=>createGrowthRuntimeHealth({integration:integration(),db:makeDB().db,timeoutMs:10001}),/GROWTH_HEALTH_INVALID_TIMEOUT/)
})
