import test from 'node:test'
import assert from 'node:assert/strict'
import { createCharacterRankingCache, projectCard, projectDetail, discoveryId, CHARACTER_TOP_TTL_MS } from '../src/services/authorCharacterDiscoveryPolicy.service.js'
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002'
const card=id=>({id,name:'Character',profile_url:'https://example.invalid/profile.webp',private_notes:'never return',author_name:'Author'})
function harness(){let clock=100000,rankCalls=0,cardCalls=0,rows=[{id:a,views_7d:10},{id:b,views_7d:0}],visible=new Set([a,b]);const cache=createCharacterRankingCache({now:()=>clock,loadRanks:async()=>{rankCalls++;return {ok:true,items:rows}},loadCards:async ids=>{cardCalls++;return {ok:true,items:ids.filter(id=>visible.has(id)).map(card)}}});return {cache,advance:n=>clock+=n,counts:()=>[rankCalls,cardCalls],setRanks:v=>rows=v,visible}}
test('strict character ID',()=>{assert.equal(discoveryId(a),a);assert.throws(()=>discoveryId('bad'),{statusCode:400})})
test('card excludes private fields',()=>assert.deepEqual(Object.keys(projectCard(card(a))),['id','name','profile_url','author_name','author_username']))
test('detail explicit allowlist and optional related story',()=>{const row=projectDetail({...card(a),gallery_urls:[],views_7d:1,related_story_id:b,private_notes:'secret',extra:'secret'});assert.equal(row.related_story_id,b);assert.equal(row.private_notes,undefined);assert.equal(row.extra,undefined)})
test('bad image or metric fails closed',()=>{assert.throws(()=>projectCard({...card(a),profile_url:'javascript:alert(1)'}));assert.throws(()=>projectDetail({...card(a),gallery_urls:[],views_7d:-1}))})
test('rank only cached; cards rechecked every request',async()=>{const h=harness();await h.cache.top10();await h.cache.top10();assert.deepEqual(h.counts(),[1,2])})
test('private or deleted card immediately omitted even within TTL',async()=>{const h=harness();await h.cache.top10();h.visible.delete(a);const r=await h.cache.top10();assert.deepEqual(r.items.map(x=>x.id),[b]);assert.equal(r.items[0].rank,1)})
test('missing card triggers bounded early refresh',async()=>{const h=harness();await h.cache.top10();h.visible.delete(a);h.setRanks([{id:b,views_7d:0}]);h.advance(60001);await h.cache.top10();assert.deepEqual(h.counts(),[2,3])})
test('refresh after thirty minutes',async()=>{const h=harness();await h.cache.top10();h.advance(CHARACTER_TOP_TTL_MS);await h.cache.top10();assert.deepEqual(h.counts(),[2,2])})
test('concurrent requests share rank refresh',async()=>{const h=harness();await Promise.all([h.cache.top10(),h.cache.top10(),h.cache.top10()]);assert.deepEqual(h.counts(),[1,3])})
test('explicit invalidation reloads ranks',async()=>{const h=harness();await h.cache.top10();h.cache.invalidate();await h.cache.top10();assert.deepEqual(h.counts(),[2,2])})
test('empty ranks do not fetch cards',async()=>{const h=harness();h.setRanks([]);assert.deepEqual((await h.cache.top10()).items,[]);assert.deepEqual(h.counts(),[1,0])})
test('reject duplicate or oversized ranking response',async()=>{const h=harness();h.setRanks([{id:a,views_7d:1},{id:a,views_7d:1}]);await assert.rejects(h.cache.top10());h.setRanks(Array.from({length:11},()=>({id:a,views_7d:0})));await assert.rejects(h.cache.top10())})
test('never serve cached card bodies after live eligibility RPC fails',async()=>{let fails=false;const cache=createCharacterRankingCache({loadRanks:async()=>({ok:true,items:[{id:a,views_7d:0}]}),loadCards:async()=>{if(fails)throw Error('database unavailable');return {ok:true,items:[card(a)]}}});await cache.top10();fails=true;await assert.rejects(cache.top10())})
