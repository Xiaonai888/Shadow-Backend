import test from 'node:test'
import assert from 'node:assert/strict'
import { createSearchVerifiedLearning as create } from '../src/services/searchVerifiedLearning.service.js'
import { createSearchCorrectionCache } from '../src/services/searchCorrectionCache.service.js'
import { searchSubmitCandidateFields as fields, withDiscoverSearchSubmitCandidate as decorate } from '../src/services/searchSubmitCandidate.service.js'
const title='កម្មសិទ្ធិអាល់ដូស៍', original='រកចំណងជើង '+title
const rows=[{id:'1',title}]
const options={enabled:true,firstPage:true}
const learn=(learning, overrides={})=>learning.remember({original,keyword:title,rows,...overrides})
test('no learning until the corrected title appears in a server result',()=>{
 const l=create();assert.equal(l.lookup(original),null);assert.equal(learn(l,{rows:[]}),false);assert.equal(learn(l,{rows:[{id:'1',title:'Other'}]}),false);assert.equal(l.lookup(original),null);assert.equal(learn(l),true);assert.equal(l.lookup(original),title)
})
test('untrusted original cannot invent a mapping, even if the target exists',()=>{
 const l=create();for(const q of ['arbitrary unrelated typo','search for another title','search for payment refund','search for preorder',title,'x'.repeat(121),null,{},['search for '+title]])assert.equal(learn(l,{original:q}),false);assert.equal(l.lookup(original),null)
})
test('only title text, not result payload or authorization, is stored',()=>{
 const l=create();const row={id:'private-id',title,description:'private'};assert.equal(learn(l,{rows:[row]}),true);row.title='Renamed';assert.equal(l.lookup(original),title);assert.equal(typeof l.lookup(original),'string')
})
test('learning expires and capacity is bounded',()=>{
 let now=0;const l=create({cache:createSearchCorrectionCache({now:()=>now,positiveTtlMs:10,maxKeys:1})});assert.equal(learn(l),true);now=10;assert.equal(l.lookup(original),null);learn(l);assert.equal(l.remember({original:'search for Rose',keyword:'Rose',rows:[{id:'2',title:'Rose'}]}),true);assert.equal(l.lookup(original),null)
})
test('learning is disabled by default and on typing, later pages or marked submit',()=>{
 const l=create();for(const extra of [{enabled:false},{firstPage:false},{submitted:true},{learnFrom:null},{learnFrom:[original]}]){assert.deepEqual(fields(title,rows,{...options,learnFrom:original,learning:l,...extra}),{});assert.equal(l.lookup(original),null)}
})
test('verification learns without returning another correction',()=>{
 const l=create();assert.deepEqual(fields(title,rows,{...options,learnFrom:original,learning:l}),{});assert.equal(l.lookup(original),title);assert.deepEqual(fields(original,[],{...options,submitted:true,learning:l}),{search_correction_candidate:title});assert.deepEqual(fields(original,rows,{...options,submitted:true,learning:l}),{});assert.deepEqual(fields(original,[],{...options,submitted:false,learning:l}),{})
})
test('learned title is only a hint and ordinary matching or pagination still wins',()=>{
 const l=create();learn(l);for(const extra of [{hasMore:true},{otherResults:true},{enabled:false}])assert.deepEqual(fields(original,[],{...options,submitted:true,learning:l,...extra}),{})
})
test('Discover learns only preferred-language story rows and never modifies shared payload',()=>{
 const l=create();const p={ok:true,type:'all',results:rows,sections:{stories:[],other_language_stories:rows}};assert.equal(decorate(p,title,{enabled:true,learnFrom:original,learning:l}),p);assert.equal(l.lookup(original),null);const verified={...p,sections:{stories:rows}};assert.equal(decorate(verified,title,{enabled:true,learnFrom:original,learning:l}),verified);assert.equal(l.lookup(original),title);assert.equal(verified.search_correction_candidate,undefined)
})
test('lookup of learned hint avoids repeated extraction in candidate selection',()=>{
 let calls=0;const l=create({suggest:()=>{calls++;return title}});learn(l);assert.equal(calls,1);for(let i=0;i<4;i++)assert.deepEqual(fields(original,[],{...options,submitted:true,learning:l}),{search_correction_candidate:title});assert.equal(calls,1)
})

test('repeated verified searches do not rerun extraction or extend the original TTL',()=>{
 let calls=0,now=0;const l=create({suggest:()=>{calls++;return title},cache:createSearchCorrectionCache({now:()=>now,positiveTtlMs:10})});assert.equal(learn(l),true);now=9;assert.equal(learn(l),true);assert.equal(calls,1);now=10;assert.equal(l.lookup(original),null)
})
