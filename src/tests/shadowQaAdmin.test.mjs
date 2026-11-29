import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaAdmin } from '../services/shadowAi/knowledge/shadowQaAdmin.service.js'
import { reviewShadowQaSnapshot } from '../services/shadowAi/knowledge/shadowQaReview.js'
import { createShadowQaCache } from '../services/shadowAi/knowledge/shadowQaCache.service.js'

const row=(n=1,override={})=>({id:`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`,scope:'support',language:'km',question:`សំណួរ ${n}`,variants:[],answer_kind:'informational',answer:`ចម្លើយ ${n}`,live_topic:null,...override})
const copy=value=>structuredClone(value)
function setup(){
  const versions=new Map([[1,{version:1,entries:[row()],created_by:'system',created_at:'2026-11-29T00:00:00Z',source_version:null}]])
  let current=1,invalidations=0,fail=false,wrong=false
  const calls=[]
  const db={rpc(name,args){calls.push({name,args:copy(args)});return {async abortSignal(signal){
    assert.ok(signal instanceof AbortSignal)
    if(fail)return {error:{message:'private'} }
    if(name==='shadow_ai_qa_read_v1')return {data:copy(versions.get(args.p_version??current)??null)}
    if(name==='shadow_ai_qa_history_v1'){
      const matches=[...versions.values()].filter(v=>args.p_before===null||v.version<args.p_before).sort((a,b)=>b.version-a.version)
      const page=matches.slice(0,args.p_limit).map(({entries,...v})=>({...v,entry_count:entries.length}))
      return {data:{versions:page,has_more:matches.length>page.length,next_before:matches.length>page.length?page.at(-1).version:null}}
    }
    assert.equal(name,'shadow_ai_qa_publish_v1')
    if(args.p_expected_version!==current)return {data:{ok:false,code:'SHADOW_AI_QA_CONFLICT'}}
    if(wrong)return {data:{ok:true,changed:true,version:999}}
    if(args.p_source_version!==null)assert.deepEqual(args.p_entries,versions.get(args.p_source_version).entries)
    if(JSON.stringify(args.p_entries)===JSON.stringify(versions.get(current).entries))return {data:{ok:true,changed:false,version:current}}
    current++
    versions.set(current,{version:current,entries:copy(args.p_entries),source_version:args.p_source_version,created_by:args.p_admin_id})
    return {data:{ok:true,changed:true,version:current}}
  }}}}
  let cache
  const admin=createShadowQaAdmin({db,invalidate(){invalidations++;cache?.invalidate()}})
  cache=createShadowQaCache({readSnapshot:()=>admin.read()})
  return {admin,cache,calls,versions,invalidations:()=>invalidations,fail:()=>{fail=true},wrong:()=>{wrong=true}}
}
const publish=(admin,version,entries)=>admin.publish('owner',{expected_version:version,entries})
test('preview reports additions, answer changes and archives without mutation',()=>{
  const result=reviewShadowQaSnapshot([row(),row(2)],[row(1,{answer:'ថ្មី'}),row(3)])
  assert.deepEqual(result.changes.map(x=>[x.action,x.match,x.answer_changed]),[['update','conflict',true],['add','new',null],['archive',null,null]])
  assert.equal(result.changed,true)
  assert.equal(reviewShadowQaSnapshot([row()],[row()]).changed,false)
})
test('preview detects conflicts and merge candidates using approved keys',()=>{
  const result=reviewShadowQaSnapshot([row()],[row(2,{question:row().question,answer:row().answer,variants:['new variant']})])
  assert.equal(result.changes[0].match,'merge_review');assert.deepEqual(result.changes[0].matched_ids,[row().id]);assert.equal(result.changes[1].action,'archive')
  assert.throws(()=>reviewShadowQaSnapshot([], [row(),row(2,{question:row().question})]),{code:'SHADOW_AI_QA_CONFLICT'})
})
test('preview uses one read and refuses stale versions',async()=>{
  const s=setup();const result=await s.admin.preview({expected_version:1,entries:[row(),row(2)]});assert.equal(result.published,false);assert.equal(s.calls.length,1);assert.equal(s.invalidations(),0)
  await assert.rejects(s.admin.preview({expected_version:2,entries:[]}),{code:'SHADOW_AI_QA_CONFLICT'});assert.equal(s.versions.size,1)
})
test('publish changes only active snapshot and refreshes cache',async()=>{
  const s=setup();assert.equal((await s.cache.getIndex()).version,1)
  const entries=[row(1,{answer:'ថ្មី'})];assert.deepEqual(await publish(s.admin,1,entries),{version:2,changed:true})
  assert.equal(s.invalidations(),1);assert.equal((await s.cache.getIndex()).lookup({scope:'support',language:'km',question:row().question}).answer,'ថ្មី');assert.deepEqual((await s.admin.read(1)).entries,[row()]);assert.equal(s.calls.filter(c=>c.name==='shadow_ai_qa_publish_v1').length,1)
})
test('unchanged publish preserves version',async()=>{const s=setup();assert.deepEqual(await publish(s.admin,1,[row()]),{version:1,changed:false});assert.equal(s.versions.size,1)})
test('concurrent stale publisher cannot overwrite',async()=>{
  const s=setup();await publish(s.admin,1,[row(2)]);await assert.rejects(publish(s.admin,1,[row(3)]),{code:'SHADOW_AI_QA_CONFLICT'});assert.deepEqual((await s.admin.read()).entries,[row(2)])
})
test('rollback publishes a new version instead of deleting history',async()=>{
  const s=setup();await publish(s.admin,1,[row(2)]);assert.deepEqual(await s.admin.rollback('owner',{expected_version:2,source_version:1}),{version:3,changed:true});assert.equal((await s.admin.read()).source_version,1);assert.deepEqual((await s.admin.read()).entries,[row()]);assert.equal(s.versions.size,3);assert.deepEqual((await s.admin.read(2)).entries,[row(2)])
})
test('invalid payload and duplicate questions never reach database',async()=>{
  const s=setup();await assert.rejects(publish(s.admin,1,[row(),row(2,{question:row().question})]),{code:'SHADOW_AI_QA_CONFLICT'});await assert.rejects(s.admin.publish('',{expected_version:1,entries:[]}));await assert.rejects(s.admin.publish('owner',{expected_version:1,entries:[],admin_id:'spoof'}));await assert.rejects(s.admin.rollback('owner',{expected_version:1,source_version:1}));assert.equal(s.calls.length,0)
})
test('history is cursor bounded and excludes entries',async()=>{
  const s=setup();await publish(s.admin,1,[row(2)]);await publish(s.admin,2,[row(3)]);const first=await s.admin.history({limit:2});assert.deepEqual(first.versions.map(v=>v.version),[3,2]);assert.equal(first.next_before,2);assert.equal(first.has_more,true);assert.ok(first.versions.every(v=>!Object.hasOwn(v,'entries')));const second=await s.admin.history({before:first.next_before,limit:2});assert.deepEqual(second.versions.map(v=>v.version),[1]);assert.equal(second.next_before,null);await assert.rejects(s.admin.history({limit:31}))
})
test('database failure and invalid write response are sanitized; invalidate ambiguous writes',async()=>{
  const s=setup();s.fail();await assert.rejects(publish(s.admin,1,[]),{code:'SHADOW_AI_QA_UNAVAILABLE',message:'Q&A knowledge is unavailable'});assert.equal(s.invalidations(),1)
  const t=setup();t.wrong();await assert.rejects(publish(t.admin,1,[]),{code:'SHADOW_AI_QA_UNAVAILABLE'});assert.equal(t.invalidations(),1)
})
test('missing historical version is explicit',async()=>{const s=setup();await assert.rejects(s.admin.read(4),{code:'SHADOW_AI_QA_NOT_FOUND'});await assert.rejects(s.admin.read(0),{code:'SHADOW_AI_QA_INVALID'})})
