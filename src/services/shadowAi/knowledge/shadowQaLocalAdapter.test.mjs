import test from 'node:test'
import assert from 'node:assert/strict'
import { interpretShadowLocalFollowup } from '../local/shadowLocalFollowup.js'
import { createShadowQaLocalAdapter } from './shadowQaLocalAdapter.js'
import { readShadowQaProtectedCases,createShadowQaApprovedCasesLoader } from './shadowQaProtectedCases.js'
import { normalizeShadowQaEvaluation,gradeShadowQaAnswer } from './shadowQaEvaluation.js'
import { resolveShadowQaAnswer } from './shadowQaAnswer.js'

const answer=createShadowQaLocalAdapter({understandReader:interpretShadowLocalFollowup})
const query=(question,scope='preorder',language='en')=>({scope,language,question})
test('real local interpreter routes all protected cases correctly',()=>{
  for(const row of normalizeShadowQaEvaluation(readShadowQaProtectedCases())){
    const result=answer(query(row.question,row.scope,row.language))
    assert.equal(gradeShadowQaAnswer(row,result).status,'correct',row.id)
  }
})
test('unknown informational query can use approved knowledge',()=>assert.deepEqual(answer(query('How do I read the guide?')),{kind:'unknown',allow_knowledge:true}))
test('personal details and malformed booking do not become FAQ answers',()=>{
  for(const q of ['my name is Sample Person','book: Other','reserve Another Book','012345678','quantity: 5'])assert.equal(answer(query(q)).kind,'blocked',q)
})
test('non-preorder scope never invents live data',()=>assert.equal(answer(query('what is the price','pdf')).kind,'unknown'))
test('protected answer never reads knowledge index',async()=>{
  const result=await resolveShadowQaAnswer({input:query('what is the price'),localAnswer:answer,getIndex:()=>{throw Error('Unexpected cache read')}})
  assert.equal(result.kind,'live');assert.equal(result.live_topic,'price');assert.equal(result.knowledge_id,null)
})
test('invalid interpreter output fails closed',()=>{
  const bad=createShadowQaLocalAdapter({understandReader:()=>({intent:'question',question:'price',items:[]})})
  assert.throws(()=>bad(query('price')),{code:'SHADOW_AI_QA_UNAVAILABLE'})
})
test('protected cases cannot be replaced by approved dataset',async()=>{
  const load=createShadowQaApprovedCasesLoader({loadApprovedCases:()=>[{...readShadowQaProtectedCases()[0],expected_kind:'unknown'}]})
  await assert.rejects(load(),{code:'SHADOW_AI_QA_GATE_UNAVAILABLE'})
})
test('case loading preserves protected cases and validates owner cases',async()=>{
  const approved={id:'custom',scope:'general',language:'en',question:'Example question?',expected_kind:'unknown',critical:false}
  const load=createShadowQaApprovedCasesLoader({loadApprovedCases:()=>[approved]})
  const rows=await load();assert.equal(rows.length,19);assert.deepEqual(rows.at(-1),approved)
  rows[0].question='changed';assert.notEqual((await load())[0].question,'changed')
})

test('local adapter uses the production reader interpreter options contract',()=>{
  const understandReader=(input,dictionary,{scope,revision}={})=>{
    assert.equal(scope,undefined)
    assert.equal(revision,undefined)
    return interpretShadowLocalFollowup(input,dictionary)
  }
  const productionContract=createShadowQaLocalAdapter({understandReader})
  for(const row of normalizeShadowQaEvaluation(readShadowQaProtectedCases())){
    const result=productionContract(query(row.question,row.scope,row.language))
    assert.equal(gradeShadowQaAnswer(row,result).status,'correct',row.id)
  }
})
