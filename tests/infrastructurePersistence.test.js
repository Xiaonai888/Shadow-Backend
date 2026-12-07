import test from 'node:test'
import assert from 'node:assert/strict'
import { createIncidentHistory } from '../src/services/infrastructureDiagnostics/incidentHistory.js'
import { createConfigurationHistory } from '../src/services/infrastructureDiagnostics/configurationHistory.js'
import { createInfrastructurePersistence, buildInfrastructureCheckpoint, INFRA_CHECKPOINT_TABLE } from '../src/services/infrastructureDiagnostics/persistence.service.js'
const t = Date.parse('2026-12-07T00:00:00Z')
const at = n => t+n*60000
const sample = (n,status) => ({measured_at:new Date(at(n)).toISOString(),probes:[{id:'cdn_image',status,code:'HTTP_ERROR'}]})
const config = (n,pattern) => ({measured_at:new Date(at(n)).toISOString(),configuration:{routes:{status:'HEALTHY',complete:true,data:[{pattern,script:'worker'}]}}})
function fakeDatabase() {
  let row={revision:0,payload:{},updated_at:null}, writes=0, error=false
  const client={from(table){assert.equal(table,INFRA_CHECKPOINT_TABLE);let patch=null,revision=null,singleton=false;const q={select(){return q},update(v){patch=v;return q},eq(k,v){if(k==='revision')revision=v;else if(k==='singleton')singleton=v;return q},maybeSingle(){return q},async abortSignal(signal){assert(signal instanceof AbortSignal);assert.equal(singleton,true);if(error)return {error:{message:'sensitive internal error'},data:null};if(patch){if(revision!==row.revision)return {data:null,error:null};writes++;row=structuredClone(patch)}return {data:structuredClone(row),error:null}}};return q}}
  return {client,get writes(){return writes},setError(v){error=v}}
}
const setup = (db,clock) => createInfrastructurePersistence({client:db.client,now:()=>clock.value})
function histories(saved=null){return {i:createIncidentHistory({checkpoint:saved?.payload?.incidents??null}),c:createConfigurationHistory({checkpoint:saved?.payload?.configuration??null})}}
const checkpoint=(h,n)=>buildInfrastructureCheckpoint(h.i,h.c,at(n))
test('first failure survives restart and opens exactly once',async()=>{
  const db=fakeDatabase(), clock={value:at(0)}, store=setup(db,clock);let s=await store.load(),h=histories(s)
  assert.equal(s.revision,0);h.i.observe(sample(0,'FAILED'));s=await store.save(s,checkpoint(h,0));assert.equal(s.saved,true)
  h=histories(await store.load());assert.deepEqual(h.i.observe(sample(0,'FAILED')),[]);assert.equal(h.i.observe(sample(1,'FAILED'))[0].type,'INCIDENT_OPENED');clock.value=at(1);s=await store.save(s,checkpoint(h,1));assert.equal(s.revision,2)
  h=histories(await store.load());assert.equal(h.i.snapshot(at(2)).active.length,1);assert.deepEqual(h.i.observe(sample(2,'FAILED')),[])
})
test('open incident and first recovery sample survive restart; unknown does not close',()=>{
  let h=histories();h.i.observe(sample(0,'FAILED'));h.i.observe(sample(1,'FAILED'));h.i.observe(sample(2,'HEALTHY'));h=histories({payload:checkpoint(h,2)})
  h.i.observe(sample(3,'UNKNOWN'));assert.equal(h.i.snapshot(at(3)).active.length,1);h.i.observe(sample(4,'HEALTHY'));h=histories({payload:checkpoint(h,4)})
  assert.equal(h.i.observe(sample(5,'HEALTHY'))[0].type,'INCIDENT_RECOVERED');assert.equal(h.i.snapshot(at(5)).active.length,0)
})
test('configuration baseline survives restart; history stores hashes not route contents',()=>{
  let h=histories();h.c.observe(config(0,'old/*'));h=histories({payload:checkpoint(h,0)});assert.equal(h.c.observe(config(1,'new/*')).length,1)
  const cp=checkpoint(h,1);assert(!JSON.stringify(cp).includes('new/*'));h=histories({payload:cp});assert.deepEqual(h.c.observe(config(2,'new/*')),[])
})
test('steady healthy state does not write repeatedly',async()=>{
  const db=fakeDatabase(),clock={value:at(0)},store=setup(db,clock);let s=await store.load(),h=histories(s)
  for(let n=0;n<8;n++){clock.value=at(n);h.i.observe(sample(n,'HEALTHY'));h.c.observe(config(n,'same/*'));s=await store.save(s,checkpoint(h,n));assert.equal(s.status,'HEALTHY')}
  assert.equal(db.writes,2);assert.equal(s.saved,false)
})
test('stale writer cannot overwrite a newer revision',async()=>{
  const db=fakeDatabase(),clock={value:at(0)},store=setup(db,clock);const first=await store.load(),second=await store.load();let h=histories();h.i.observe(sample(0,'FAILED'));assert.equal((await store.save(first,checkpoint(h,0))).saved,true)
  h=histories();h.i.observe(sample(0,'HEALTHY'));assert.equal((await store.save(second,checkpoint(h,0))).code,'CHECKPOINT_REVISION_CONFLICT');assert.equal(db.writes,1)
})
test('database failure is unknown and internal message is not exposed',async()=>{
  const db=fakeDatabase(),clock={value:at(0)},store=setup(db,clock);const s=await store.load();db.setError(true);let h=histories();h.i.observe(sample(0,'FAILED'));assert.equal((await store.load()).status,'UNKNOWN');const out=await store.save(s,checkpoint(h,0));assert.equal(out.code,'CHECKPOINT_WRITE_FAILED');assert(!JSON.stringify(out).includes('sensitive'))
})
test('malformed checkpoint cannot silently reset incident history',()=>{
  assert.throws(()=>createIncidentHistory({checkpoint:{version:1,states:[{check_id:'cdn_image',state:{open:true}}],events:[],latest_time:t}}),/INVALID_INCIDENT_CHECKPOINT/)
  assert.throws(()=>createConfigurationHistory({checkpoint:{version:1,baseline:[{scope:'cloudflare_routes',hash:'invalid',time:t}],events:[]}}),/INVALID_CONFIGURATION_CHECKPOINT/)
})
test('expired events are pruned on save, open incident state is retained',async()=>{
  const db=fakeDatabase(),clock={value:at(1)},store=setup(db,clock);let h=histories();h.i.observe(sample(0,'FAILED'));h.i.observe(sample(1,'FAILED'));let s=await store.save(await store.load(),checkpoint(h,1));assert.equal(s.payload.incidents.events.length,1)
  clock.value=at(1)+31*86400000;h=histories(await store.load());s=await store.save(s,buildInfrastructureCheckpoint(h.i,h.c,clock.value));assert.equal(s.saved,true);assert.equal(s.payload.incidents.events.length,0);assert.equal(s.payload.incidents.states[0].state.open,true)
})
