import test from 'node:test'
import assert from 'node:assert/strict'
import { runSmartSearchSmoke } from '../scripts/smartSearchSmoke.mjs'
const id='c67d0188-fc2e-433b-a960-858cc3883028',title='កំពូលអ្នកកប់សព'
const row={id,title}
function fake({enabled=false,breakTypo=false}={}){
 const calls=[]
 const fetchImpl=async (url,options)=>{
  const u=new URL(url),p=u.searchParams;calls.push(u)
  assert.equal(options.method,'GET');assert.equal(options.redirect,'error')
  const q=p.get('q')||p.get('search'), phrase=q.startsWith('រកចំណងជើង ')
  let stories=phrase||p.has('genre_filter')||(breakTypo&&q==='កំពូលអ្នកកបសព')?[]:[row]
  const body=u.pathname==='/api/discover-search'?{ok:true,sections:{stories}}:{ok:true,stories,pagination:{has_more:false}}
  if(enabled&&phrase&&p.get('search_submit')==='1')body.search_correction_candidate=title
  return {ok:true,json:async()=>body}
 }
 return {calls,fetchImpl}
}
test('disabled smoke uses 16 bounded read-only GETs and reports exact/typo/quick contracts',async()=>{
 const {calls,fetchImpl}=fake();const result=await runSmartSearchSmoke({baseUrl:'http://localhost:10000',fetchImpl,local:'off'});
 assert.equal(result.ok,true);assert.equal(result.requests,16);assert.equal(calls.length,16);assert.ok(calls.every(u=>!u.searchParams.has('search_learn_from')))
})
test('enabled smoke verifies each candidate with one same-scope GET',async()=>{
 const {calls,fetchImpl}=fake({enabled:true});const result=await runSmartSearchSmoke({baseUrl:'https://example.test',fetchImpl,local:'on'})
 assert.equal(result.ok,true);assert.equal(result.requests,19);assert.equal(calls.filter(u=>u.searchParams.has('search_learn_from')).length,3)
})
test('a missing typo result fails instead of being reported as successful',async()=>{
 const {fetchImpl}=fake({breakTypo:true});const r=await runSmartSearchSmoke({baseUrl:'https://example.test',fetchImpl,local:'skip'})
 assert.equal(r.ok,false);assert.equal(r.requests,9);assert.equal(r.checks.filter(c=>c.status==='FAIL').length,3)
})
test('invalid configuration does not send a request',async()=>{
 for(const baseUrl of ['file:///tmp/a','https://user:password@example.test','https://example.test/path'])await assert.rejects(runSmartSearchSmoke({baseUrl,fetchImpl:()=>assert.fail('network')}))
})

test('original long query is exercised and adult leakage fails the smoke test',async()=>{
 const {fetchImpl}=fake();const r=await runSmartSearchSmoke({baseUrl:'https://example.test',local:'off',fetchImpl:async(u,o)=>{
  if(new URL(u).searchParams.get('q')==='រកចំណងជើង កម្មសិទ្ធិអាល់ដូស៍')return {ok:true,json:async()=>({ok:true,sections:{stories:[],other_language_stories:[{id:'4c80648d-092e-40d3-84cf-c1ab125d6b28'}]}})}
  return fetchImpl(u,o)
 }});assert.equal(r.ok,false);assert.equal(r.checks.find(c=>c.name==='discover:long_query_guest').status,'FAIL')
})
