import test from 'node:test'
import assert from 'node:assert/strict'
import {buildInfrastructureTargets} from '../src/services/infrastructureDiagnostics/targets.js'
import {probeInfrastructureTarget} from '../src/services/infrastructureDiagnostics/probe.service.js'
import {classifyInfrastructure} from '../src/services/infrastructureDiagnostics/classifier.js'
import {runExternalMonitor} from '../scripts/infrastructureExternalMonitor.mjs'

const target=buildInfrastructureTargets({}).find(t=>t.id==='cdn_delivery')
const prefix='https://cdn.shadowerabook.site/story-covers/'
const cover=(folder,file='cover.jpg')=>({cover_url:prefix+folder+'/'+file})
const good=()=>new Response(Uint8Array.from([255,216,255,224,1,2,3,4]),{status:206,headers:{'content-type':'image/jpeg'}})
const missing=()=>new Response(null,{status:404})
const stories=(items)=>new Response(JSON.stringify({ok:true,stories:items}),{headers:{'content-type':'application/json'}})
const fake=(items,reply=good)=>{const calls=[];return {calls,fetchImpl:async (url,options)=>{calls.push({url,options});if(url===target.url)return stories(items);return reply(url)}}}
const sample=async (f,t=target)=>probeInfrastructureTarget(t,{fetchImpl:f.fetchImpl})
const p=(id,status,code='OK')=>({id,status,code})

test('checks at most three distinct public story directories with bounded Range requests',async()=>{
 const f=fake([cover('a'),cover('a','second.jpg'),cover('b'),cover('c'),cover('d')]);const r=await sample(f)
 assert.equal(r.status,'HEALTHY');assert.equal(r.sample_count,3);assert.equal(r.healthy_count,3)
 assert.equal(f.calls.length,4);assert.deepEqual(f.calls.slice(1).map(c=>c.url),[cover('a').cover_url,cover('b').cover_url,cover('c').cover_url]);assert(f.calls.every(c=>c.options.redirect==='manual'));assert(f.calls.slice(1).every(c=>c.options.headers.Range==='bytes=0-15'))
 // The public probe result is an exact allowlisted projection; no cover URL,
 // directory, story payload or response header can appear in the evidence.
 assert.ok(Number.isInteger(r.latency_ms) && r.latency_ms >= 0)
 assert.deepEqual(r, {
  id: 'cdn_delivery', status: 'HEALTHY', code: 'OK', latency_ms: r.latency_ms,
  sample_count: 3, healthy_count: 3, failed_count: 0, unknown_count: 0,
  samples: Array.from({length: 3}, () => ({status: 'HEALTHY', code: 'OK'})),
 })
})
test('rejects private, signed, foreign, traversal and duplicate directory URLs; no fetch on insufficient sample',async()=>{
 const f=fake([{cover_url:'https://evil.test/story-covers/a/a.jpg'},{cover_url:'https://cdn.shadowerabook.site/private-pdfs/a.pdf'},{cover_url:prefix+'b/a.jpg?token=x'},{cover_url:prefix+'x/../b/a.jpg'},cover('a')]);const r=await sample(f);assert.equal(r.code,'CDN_SAMPLE_INSUFFICIENT');assert.equal(f.calls.length,1)
 const d=fake([cover('a'),cover('a','b.jpg')]);assert.equal((await sample(d)).code,'CDN_SAMPLE_INSUFFICIENT');assert.equal(d.calls.length,1)
})
test('one failed image among healthy covers is partial, not an outage',async()=>{
 const f=fake([cover('a'),cover('b'),cover('c')],url=>url===cover('a').cover_url?missing():good());const r=await sample(f);assert.equal(r.status,'UNKNOWN');assert.equal(r.code,'CDN_SAMPLE_MIXED_OR_UNVERIFIED');assert.equal(r.healthy_count,2);assert.equal(r.failed_count,1);assert.equal(classifyInfrastructure([r]).status,'PARTIAL')
})
test('two or more independently sampled failures establish only a multi-image symptom',async()=>{
 const r=await sample(fake([cover('a'),cover('b')],missing));assert.equal(r.status,'FAILED');assert.equal(r.code,'CDN_MULTIPLE_IMAGES_FAILED');assert.equal(r.failed_count,2);const d=classifyInfrastructure([r]);assert.equal(d.status,'FAILED');assert.equal(d.findings[0].confidence,'CONFIRMED_SYMPTOM')
})
test('unknown responses prevent broad failure claim',async()=>{
 const r=await sample(fake([cover('a'),cover('b')],url=>url===cover('a').cover_url?missing():new Response(null,{status:429})));assert.equal(r.status,'UNKNOWN');assert.equal(r.unknown_count,1)
})
test('source unavailable, invalid payload and arbitrary target never imply CDN failure',async()=>{
 for(const response of [()=>new Response(null,{status:503}),()=>new Response('bad',{headers:{'content-type':'application/json'}}),()=>new Response('{}',{headers:{'content-type':'application/json'}})]){const r=await sample({fetchImpl:async()=>response()});assert.equal(r.status,'UNKNOWN')}
 const r=await sample({fetchImpl:async()=>{throw Error('must not fetch')}},{...target,url:'https://evil.test'});assert.equal(r.code,'CDN_SAMPLE_TARGET_INVALID')
})
test('fixed canary missing in R2 is partial while preserving original evidence',()=>{
 const d=classifyInfrastructure([p('r2_object','FAILED','R2_OBJECT_NOT_FOUND'),p('cdn_image','FAILED','HTTP_404'),p('cdn_delivery','HEALTHY')]);assert.equal(d.status,'PARTIAL');assert(d.findings.some(f=>f.code==='R2_CANARY_MISSING'));assert.deepEqual(d.failed_checks,['r2_object','cdn_image'])
 assert.equal(classifyInfrastructure([p('r2_object','FAILED','R2_OBJECT_NOT_FOUND'),p('cdn_image','FAILED','HTTP_404'),p('cdn_delivery','FAILED','CDN_MULTIPLE_IMAGES_FAILED')]).status,'FAILED')
})
test('external monitor retains repeated canary 404 but does not fail job for one object',async()=>{
 const r=await runExternalMonitor({env:{},probe:async t=>t.id==='cdn_image'?p(t.id,'FAILED','HTTP_404'):p(t.id,'HEALTHY'),sleep:async()=>{}});assert.equal(r.status,'PARTIAL');assert.equal(r.confirmed_failed_checks.length,0);assert.equal(r.rechecks.find(x=>x.id==='cdn_image').status,'FAILED');assert(r.diagnosis.findings.some(f=>f.code==='CDN_CANARY_FAILURE'))
})
test('external repeated multi-image failure is confirmed with sanitized sample counts',async()=>{
 const r=await runExternalMonitor({env:{},probe:async t=>t.id==='cdn_delivery'?{...p(t.id,'FAILED','CDN_MULTIPLE_IMAGES_FAILED'),sample_count:2,healthy_count:0,failed_count:2,unknown_count:0,private:'secret'}:p(t.id,'HEALTHY'),sleep:async()=>{}});assert.equal(r.status,'FAILED');assert.deepEqual(r.confirmed_failed_checks,['cdn_delivery']);assert.equal(r.rechecks.find(x=>x.id==='cdn_delivery').failed_count,2);assert(!JSON.stringify(r).includes('secret'))
})
