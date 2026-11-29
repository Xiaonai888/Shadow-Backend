import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaWordImport } from './shadowQaWordImport.service.js'
import { previewShadowQaWord } from './shadowQaWordPreview.js'
import { parseShadowQaWordText } from './shadowQaWordParser.js'

const input={filename:'faq.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from([80,75,3,4,0]),scope:'support',language:'en',expected_version:2}
const snapshot={version:2,entries:[]}
const prepareDocument=async ({language})=>({kind:'document',language,text:'Q: How do I sign in?\nA: Open sign in.'})
const preview=(text,entries=[])=>previewShadowQaWord({pairs:parseShadowQaWordText(text),snapshot:{version:2,entries},scope:'support',language:'en'})
test('preview has stable ids, source fingerprint and no publish',async()=>{
  let reads=0
  const service=createShadowQaWordImport({prepareDocument,qaAdmin:{read:async()=>{reads++;return snapshot}}})
  const a=await service.preview(input),b=await service.preview(input)
  assert.equal(reads,2);assert.equal(a.rows[0].action,'new');assert.equal(a.rows[0].entry.id,b.rows[0].entry.id);assert.equal(a.source.sha256.length,64);assert.equal(a.published,false);assert.equal(a.external_requests,0)
})
test('same question duplicates and conflicting answers are separate',()=>{
  const old=preview('Q: How to sign in?\nA: Open sign in.').rows[0].entry
  assert.equal(preview('Q: HOW TO SIGN IN?\nA: Open sign in.',[old]).rows[0].action,'duplicate')
  assert.equal(preview('Q: How to sign in?\nA: Pay a fee.',[old]).rows[0].action,'conflict')
})
test('import conflicts mark all competing rows and duplicate rows cannot become new',()=>{
  assert.deepEqual(preview('Q: Sign in?\nA: First.\nQ: Sign in?\nA: Second.').rows.map(r=>r.action),['import_conflict','import_conflict'])
  assert.deepEqual(preview('Q: Sign in?\nA: First.\nQ: Sign in?\nA: First.').rows.map(r=>r.action),['new','import_duplicate'])
})
test('reject stale version, wrong format and oversize before accepting preview',async()=>{
  const service=createShadowQaWordImport({prepareDocument,qaAdmin:{read:async()=>snapshot}})
  await assert.rejects(service.preview({...input,expected_version:1}),{code:'SHADOW_AI_QA_CONFLICT'})
  for(const changes of [{filename:'faq.docm'},{mime:'text/plain'},{buffer:Buffer.alloc(4)},{buffer:Buffer.alloc(2097153)},{filename:'../faq.docx'}])await assert.rejects(service.preview({...input,...changes}),{code:'SHADOW_AI_QA_INVALID'})
})
test('one import in flight and lock clears after failure',async()=>{
  let release
  const service=createShadowQaWordImport({prepareDocument:()=>new Promise((_,reject)=>{release=reject}),qaAdmin:{read:async()=>snapshot}})
  const first=service.preview(input)
  await assert.rejects(service.preview(input),{code:'SHADOW_AI_QA_BUSY'})
  release(new Error('extract failed'));await assert.rejects(first,/extract failed/)
  const second=service.preview(input);release(new Error('extract failed'));await assert.rejects(second,/extract failed/)
})
test('capacity overflow is reported, not silently truncated',()=>{
  const entries=Array.from({length:500},(_,i)=>({id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,scope:'support',language:'en',question:`Question ${i}`,variants:[],answer_kind:'informational',answer:'Answer',live_topic:null}))
  const result=preview('Q: New question?\nA: New answer.',entries)
  assert.equal(result.capacity_ok,false);assert.equal(result.published,false)
})
