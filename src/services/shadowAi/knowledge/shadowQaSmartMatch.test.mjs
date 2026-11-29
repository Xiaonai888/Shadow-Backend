import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaSmartMatch } from './shadowQaSmartMatch.js'

const row=(n,question,scope='support',language='en',variants=[])=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,scope,language,question,variants,answer_kind:'informational',answer:'Verified information',live_topic:null})
const ask=(question,extra={})=>({scope:'support',language:'en',question,...extra})
test('exact variant ranks first and is not a fuzzy suggestion',()=>{
  const index=createShadowQaSmartMatch([row(1,'How do I read a book?','support','en',['How can I read a book?']),row(2,'How can I read a story?')])
  assert.deepEqual(index.suggest(ask('HOW CAN I READ A BOOK?!'))[0],{id:row(1,'x').id,question:'How can I read a book?',score:1,match:'exact',review_only:false})
})
test('similar spelling remains review-only including opposite meaning',()=>{
  const index=createShadowQaSmartMatch([row(1,'How can I delete my account?')])
  const [hit]=index.suggest(ask('How can I not delete my account?'))
  assert.equal(hit.review_only,true);assert.equal(hit.match,'lexical_similarity');assert.ok(hit.score<1)
})
test('never compares different languages or scopes',()=>{
  const index=createShadowQaSmartMatch([row(1,'Read a book','reader'),row(2,'Read a book','support','km')])
  assert.deepEqual(index.suggest(ask('Read a book')),[])
})
test('short phrases have no fuzzy results',()=>assert.deepEqual(createShadowQaSmartMatch([row(1,'paid')]).suggest(ask('pay')),[]))
test('limit and invalid input enforced',()=>{
  const index=createShadowQaSmartMatch([row(1,'How to read a story?'),row(2,'How to read a novel?')])
  assert.equal(index.suggest(ask('How to read a book?',{limit:1})).length,1)
  assert.throws(()=>index.suggest(ask('hello',{limit:6})))
})
