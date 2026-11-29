import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaApprovedCasesStore,normalizeShadowQaApprovedCases } from './shadowQaApprovedCases.service.js'
import { createShadowQaApprovedCasesLoader } from './shadowQaProtectedCases.js'

const row={id:'test1',scope:'general',language:'en',question:'What is Shadow?',expected_kind:'answer',accepted_answers:['A reading platform.'],critical:false}
const mock=handler=>({rpc(name,args){return {abortSignal:async()=>({data:await handler(name,args),error:null})}}})
test('approved cases normalize without internal grading fields',()=>{
  assert.deepEqual(normalizeShadowQaApprovedCases([row]),[{...row,accepted_answers:['a reading platform.']}])
  assert.deepEqual(normalizeShadowQaApprovedCases([]),[])
})
test('reserved identifiers, duplicate and oversized cases are rejected',()=>{
  for(const cases of [[{...row,id:'protected_price_en'}],[row,row],Array.from({length:33},(_,i)=>({...row,id:`id${i}`}))])assert.throws(()=>normalizeShadowQaApprovedCases(cases))
})
test('approved cases loader preserves all protected tests',async()=>{
  const store=createShadowQaApprovedCasesStore({db:mock((name)=>{assert.equal(name,'shadow_ai_qa_approved_cases_read_v1');return {version:1,cases:[row]}})})
  const cases=await createShadowQaApprovedCasesLoader({loadApprovedCases:store.loadApprovedCases})()
  assert.equal(cases.length,19);assert.equal(cases[18].id,'test1')
})
test('replace sends normalized cases and expected version',async()=>{
  const store=createShadowQaApprovedCasesStore({db:mock((name,args)=>{
    assert.equal(name,'shadow_ai_qa_approved_cases_publish_v1');assert.equal(args.p_expected_version,2);assert.equal(args.p_admin_id,'owner');assert.deepEqual(args.p_cases,normalizeShadowQaApprovedCases([row]));return {ok:true,changed:true,version:3}
  })})
  assert.deepEqual(await store.replace('owner',{expected_version:2,cases:[row]}),{version:3,changed:true})
})
test('stale version cannot overwrite approved dataset',async()=>{
  const store=createShadowQaApprovedCasesStore({db:mock(()=>({ok:false,code:'SHADOW_AI_QA_CONFLICT'}))})
  await assert.rejects(store.replace('owner',{expected_version:1,cases:[]}),{statusCode:409})
})
test('database failure does not silently return empty dataset',async()=>{
  const store=createShadowQaApprovedCasesStore({db:mock(()=>null)})
  await assert.rejects(store.loadApprovedCases(),{statusCode:503})
})
