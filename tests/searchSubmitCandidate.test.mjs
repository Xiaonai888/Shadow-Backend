import test from 'node:test'
import assert from 'node:assert/strict'
import { searchSubmitCandidateFields as fields, withDiscoverSearchSubmitCandidate as decorate } from '../src/services/searchSubmitCandidate.service.js'
const title='កម្មសិទ្ធិអាល់ដូស៍', q='រកចំណងជើង '+title
const opt={submitted:true, firstPage:true, enabled:true}
const payload=()=>({ok:true,type:'all',results:[],sections:{readers:[],pages:[],stories:[],other_language_stories:[],pdfs:[],posts:[]}})
test('explicit title extraction is local and labeled unverified candidate',()=>assert.deepEqual(fields(q,[],opt),{search_correction_candidate:title}))
test('typing, later pages, existing results and disabled setting never suggest',()=>{
  for(const o of [{submitted:false},{firstPage:false},{hasMore:true},{otherResults:true},{enabled:false}])assert.deepEqual(fields(q,[],{...opt,...o}),{})
  assert.deepEqual(fields(q,[{id:'1',title}],opt),{})
})
test('invalid inputs, plain titles and protected messages fail closed',()=>{
  for(const keyword of [null,'',title,'search for payment refund','search for login error','forgot the title'])assert.deepEqual(fields(keyword,[],opt),{})
  assert.deepEqual(fields(q,null,opt),{})
})
test('Discover cache payload stays immutable; only submitted response gets hint',()=>{
  const p=payload(), result=decorate(p,q,{submitted:true,enabled:true})
  assert.equal(result.search_correction_candidate,title);assert.notEqual(result,p);assert.equal(p.search_correction_candidate,undefined)
  assert.equal(decorate(p,q,{submitted:false,enabled:true}),p)
})
test('Discover other sections, language and malformed response prevent fallback',()=>{
  for(const key of Object.keys(payload().sections)){const p=payload();p.sections[key].push({id:'1'});assert.equal(decorate(p,q,opt),p)}
  for(const p of [{...payload(),type:'pdfs'},{...payload(),ok:false},{...payload(),results:[{}]},{...payload(),sections:{stories:[]}}])assert.equal(decorate(p,q,opt),p)
})
