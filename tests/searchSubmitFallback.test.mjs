import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestAcademySearchCorrection as suggest } from '../src/services/shadowAcademySearchCorrection.service.js'
import { createSearchSubmitFallback as create } from '../src/services/searchSubmitFallback.service.js'
const title='កម្មសិទ្ធិអាល់ដូស៍', keyword='រកចំណងជើង '+title
const args={keyword,items:[],scope:['genre','Khmer',false],actorId:'reader-1',submitted:true,searchStatus:'complete'}
test('Academy understands explicit English and Khmer title search',()=>{assert.equal(suggest({keyword:'search for The Last Rose'}),'The Last Rose');assert.equal(suggest({keyword}),title)})
test('no invented title or protected support/preorder/payment task',()=>{for(const keyword of [title,'forgot the title','search for payment refund','search for preorder','search for login error','search for "one" and "two"'])assert.equal(suggest({keyword}),null)})
test('disabled by default and requires a real verifier before enabling',async()=>{assert.equal((await create()(args)).reason,'disabled');assert.throws(()=>create({enabled:true}))})
test('no verification for typing or usable results',async()=>{const run=create({enabled:true,verifyCorrection:()=>assert.fail('unexpected verification')});assert.equal((await run({...args,submitted:false})).reason,'not_submitted');assert.equal((await run({...args,items:[{id:'1',title:keyword}]})).reason,'confidence_not_low')})
test('local candidate must be verified under original scope',async()=>{let calls=0;const run=create({enabled:true,verifyCorrection:async x=>{calls++;assert.deepEqual(x.scope,args.scope);assert.equal(x.correction,title);return true}});const r=await run(args);assert.equal(r.correction,title);assert.equal(calls,1);assert.equal((await run(args)).source,'cache');assert.equal(calls,2)})
test('unverified candidate is rejected and negative cached',async()=>{const run=create({enabled:true,verifyCorrection:async()=>false});assert.equal((await run(args)).reason,'unverified_correction');assert.equal((await run(args)).reason,'negative_cache_hit')})
