import test from 'node:test'
import assert from 'node:assert/strict'
import { interpretShadowLocalFollowup } from '../local/shadowLocalFollowup.js'
import { createShadowQaIntegration } from './shadowQaIntegration.service.js'

const entry={id:'11111111-1111-4111-8111-111111111111',scope:'general',language:'en',question:'Where is the guide?',variants:[],answer_kind:'informational',answer:'Read the guide.',live_topic:null}
const approved={id:'guide',scope:'general',language:'en',question:entry.question,expected_kind:'answer',accepted_answers:[entry.answer],critical:true}
function setup(cases=[approved]){
  let version=1,entries=[entry],reads=0,writes=0
  const db={rpc(name,args){return {async abortSignal(){if(name==='shadow_ai_qa_read_v1'){reads++;return {data:{version,entries}}}if(name==='shadow_ai_qa_publish_v1'){writes++;version++;entries=args.p_entries;return {data:{ok:true,changed:true,version}}}throw Error('Unexpected RPC')}}}}
  const service=createShadowQaIntegration({db,understandReader:interpretShadowLocalFollowup,loadApprovedCases:()=>cases})
  return {...service,reads:()=>reads,writes:()=>writes}
}
const query={scope:entry.scope,language:entry.language,question:entry.question}
test('local-only and protected live tests do not read Supabase',async()=>{
  const s=setup();assert.equal((await s.management.test({...query,mode:'local_only'})).kind,'unknown')
  assert.equal((await s.management.test({mode:'full_knowledge',scope:'preorder',language:'en',question:'price'})).kind,'live');assert.equal(s.reads(),0)
})
test('full knowledge uses shared cache and never writes on test',async()=>{
  const s=setup();for(let i=0;i<3;i++)assert.equal((await s.management.test({...query,mode:'full_knowledge'})).answer,entry.answer)
  assert.equal(s.reads(),1);assert.equal(s.writes(),0)
})
test('protected and owner cases pass gate and invalidate cache',async()=>{
  const s=setup();await s.management.test({...query,mode:'full_knowledge'})
  const result=await s.management.publish('owner',{expected_version:1,entries:[{...entry,variants:['Guide location?']}]})
  assert.equal(result.regression.case_count,19);assert.equal(s.writes(),1);assert.equal((await s.qaCache.getIndex()).version,2)
})
test('owner regression blocks a changed answer without write',async()=>{
  const s=setup();await assert.rejects(s.management.publish('owner',{expected_version:1,entries:[{...entry,answer:'Wrong.'}]}),{code:'SHADOW_AI_QA_REGRESSION'});assert.equal(s.writes(),0)
})
test('missing owner dataset fails closed',async()=>{
  const s=setup(null);await assert.rejects(s.management.publish('owner',{expected_version:1,entries:[entry]}),{code:'SHADOW_AI_QA_GATE_UNAVAILABLE'});assert.equal(s.writes(),0)
})
