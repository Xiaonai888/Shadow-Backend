import test from 'node:test'
import assert from 'node:assert/strict'
import { prepareShadowQaAcademySource } from './shadowQaAcademySource.js'
import { createShadowQaAcademyReview } from './shadowQaAcademyReview.service.js'

const sourceId='11111111-1111-4111-8111-111111111111'
const source={id:sourceId,kind:'qa',current_version:3,version:3,language:'en',question:'How can I read a story?',chunks:['Open the story page.','Choose an episode.'],deleted:false}
const selection={source_id:sourceId,source_version:3,scope:'reader',language:'en'}
const candidate=()=>prepareShadowQaAcademySource(source,selection)
const service=(entries=[],src=source,version=2)=>createShadowQaAcademyReview({academyStore:{read:async id=>{assert.equal(id,sourceId);return src}},qaAdmin:{read:async()=>({version,entries})}})
const request={expected_version:2,selection}
test('source Q&A retains full answer and stable identifier',()=>{
  const a=candidate(),b=prepareShadowQaAcademySource({...source,version:4,current_version:4,question:'How to read?',chunks:['New verified text']},{...selection,source_version:4})
  assert.equal(a.entry.id,b.entry.id);assert.equal(a.entry.answer,'Open the story page.\n\nChoose an episode.');assert.notEqual(a.provenance.content_sha256,b.provenance.content_sha256);assert.equal(a.review_required,true)
})
test('document chunk requires explicit question and selection',()=>{
  const doc={...source,kind:'document',question:null}
  assert.throws(()=>prepareShadowQaAcademySource(doc,selection))
  const a=prepareShadowQaAcademySource(doc,{...selection,chunk_no:2,question:'What is the next step?'})
  assert.equal(a.entry.answer,'Choose an episode.');assert.equal(a.provenance.chunk_no,2)
})
test('reject deleted, stale or wrong-language sources',()=>{
  for(const bad of [{...source,deleted:true},{...source,current_version:4},{...source,id:'22222222-2222-4222-8222-222222222222'},{...source,language:'km'}])assert.throws(()=>prepareShadowQaAcademySource(bad,selection))
})
test('oversized Q&A is rejected not truncated',()=>assert.throws(()=>prepareShadowQaAcademySource({...source,chunks:['a'.repeat(1500),'b'.repeat(1500)]},selection)))
test('new preview returns proposal only and no publish',async()=>{
  const result=await service().preview(request)
  assert.equal(result.match.action,'new');assert.equal(result.proposal.entries.length,1);assert.equal(result.proposal.expected_version,2);assert.equal(result.published,false);assert.equal(result.external_requests,0)
})
test('duplicate and changed answers require explicit review without proposal',async()=>{
  const duplicate=await service([candidate().entry]).preview(request)
  assert.equal(duplicate.match.action,'duplicate');assert.equal(duplicate.proposal,null)
  const changed=await service([{...candidate().entry,answer:'Old answer'}]).preview(request)
  assert.equal(changed.match.action,'conflict');assert.equal(changed.proposal,null)
})
test('different identifier with same question conflicts safely',async()=>{
  const result=await service([{...candidate().entry,id:'22222222-2222-4222-8222-222222222222',answer:'Another answer'}]).preview(request)
  assert.equal(result.match.action,'conflict');assert.equal(result.proposal,null)
})
test('stale knowledge version fails before Academy read',async()=>{
  let reads=0
  const review=createShadowQaAcademyReview({academyStore:{read:async()=>{reads++;return source}},qaAdmin:{read:async()=>({version:3,entries:[]})}})
  await assert.rejects(review.preview(request),{code:'SHADOW_AI_QA_CONFLICT'});assert.equal(reads,0)
})
