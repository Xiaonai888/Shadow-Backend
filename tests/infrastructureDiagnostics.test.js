import test from 'node:test'
import assert from 'node:assert/strict'
import { buildInfrastructureTargets } from '../src/services/infrastructureDiagnostics/targets.js'
import { probeInfrastructureTarget } from '../src/services/infrastructureDiagnostics/probe.service.js'
import { classifyInfrastructure } from '../src/services/infrastructureDiagnostics/classifier.js'
import { createInfrastructureRunner } from '../src/services/infrastructureDiagnostics/runner.service.js'

const http = (kind, response, extra = {}) => probeInfrastructureTarget({ id: 'test', kind, url: 'https://example.test', ...extra }, { fetchImpl: async () => response })
const json = (body, headers = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', ...headers } })
const p = (id, status, code = 'OK') => ({ id, status, code })

test('targets use fixed domains and public canary, invalid URLs/keys disabled', () => {
  const t = buildInfrastructureTargets({ SHADOW_INFRA_READER_VERCEL_URL: 'https://foo.vercel.app/', SHADOW_INFRA_ADMIN_VERCEL_URL: 'https://foo.vercel.app.evil.test', SHADOW_INFRA_R2_CANARY_KEY: 'story-covers/a.webp' })
  assert.equal(t.find(x => x.id === 'reader_vercel').url, 'https://foo.vercel.app')
  assert.equal(t.find(x => x.id === 'admin_vercel').url, null)
  assert.equal(t.find(x => x.id === 'cdn_image').url, 'https://cdn.shadowerabook.site/story-covers/a.webp')
  for (const key of ['private/a.png', 'story-covers/../secret', 'story-covers/%2fsecret']) assert.equal(buildInfrastructureTargets({ SHADOW_INFRA_R2_CANARY_KEY: key }).find(x => x.id === 'r2_object').key, null)
})
test('health requires correct backend service', async () => {
  assert.equal((await http('health', json({ok:true, service:'shadow-backend'}))).status, 'HEALTHY')
  assert.equal((await http('health', json({ok:true}))).code, 'INVALID_HEALTH_RESPONSE')
})
test('public API validates JSON and CORS', async () => {
  const origin = 'https://www.shadowerabook.site'
  assert.equal((await http('stories', json({ok:true, stories:[]}, {'access-control-allow-origin':origin}), {origin})).status, 'HEALTHY')
  assert.equal((await http('stories', json({ok:true, stories:[]}), {origin})).code, 'CORS_ORIGIN_MISMATCH')
  assert.equal((await http('stories', json({ok:true}), {origin})).code, 'INVALID_STORIES_RESPONSE')
})
test('HTML shell and challenge distinguished from successful deployment', async () => {
  assert.equal((await http('html', new Response('<div id="root"></div>', {headers:{'content-type':'text/html'}}))).status, 'HEALTHY')
  assert.equal((await http('html', new Response('<html>Error</html>', {headers:{'content-type':'text/html'}}))).status, 'UNKNOWN')
  assert.equal((await http('html', new Response('challenge', {status:403, headers:{'cf-mitigated':'challenge'}}))).code, 'CLOUDFLARE_CHALLENGE')
  assert.equal((await http('html', new Response('protected', {status:401}), {protectedDeployment:true})).status, 'UNKNOWN')
})
test('image signature, HTTP failure and CORP are checked', async () => {
  const bytes = Uint8Array.from([255,216,255,224,1,2,3,4])
  const image = extra => new Response(bytes, {headers:{'content-type':'image/jpeg', ...extra}})
  assert.equal((await http('image', image({}))).status, 'HEALTHY')
  assert.equal((await http('image', image({'cross-origin-resource-policy':'same-origin'}))).code, 'CROSS_ORIGIN_IMAGE_BLOCKED')
  assert.equal((await http('image', new Response('no', {headers:{'content-type':'image/jpeg'}}))).code, 'INVALID_IMAGE_RESPONSE')
  assert.equal((await http('image', new Response(null,{status:404}))).code, 'HTTP_404')
})
test('redirects never followed; no secret/error message in result', async () => {
  let options
  const target = { id:'x', kind:'html', url:'https://example.test' }
  const redirect = await probeInfrastructureTarget(target, {fetchImpl:async (_url, opts) => {options=opts; return new Response(null,{status:302,headers:{location:'https://private.test/token'}})}})
  assert.equal(options.redirect,'manual')
  assert.equal(redirect.status,'UNKNOWN')
  assert.ok(!JSON.stringify(redirect).includes('private.test'))
  const bad = await probeInfrastructureTarget(target,{fetchImpl:async()=>{throw new Error('secret credential')}})
  assert.ok(!JSON.stringify(bad).includes('secret credential'))
})
test('missing canary does not call R2, database adapter can be injected', async () => {
  const out = await probeInfrastructureTarget({id:'r2_object',kind:'r2'}, {r2:async()=>{throw Error('should not run')}})
  assert.equal(out.status,'UNKNOWN')
  assert.equal((await probeInfrastructureTarget({id:'supabase_db',kind:'database'}, {database:async()=>({status:'HEALTHY',code:'OK'})})).status,'HEALTHY')
})
test('CDN/R2 incident isolates delivery without claiming exact Worker root cause', () => {
  const d = classifyInfrastructure([p('r2_object','HEALTHY'),p('cdn_image','FAILED','HTTP_404')])
  assert.equal(d.status,'FAILED')
  assert.equal(d.findings[0].code,'PUBLIC_CDN_DELIVERY_FAILURE')
  assert.equal(d.findings[0].confidence,'SUSPECTED')
})
test('domain, deployment and CORS evidence distinguish symptoms', () => {
  const d=classifyInfrastructure([p('reader_vercel','HEALTHY'),p('reader_domain','FAILED'),p('admin_vercel','UNKNOWN'),p('admin_domain','FAILED'),p('public_api','FAILED','CORS_ORIGIN_MISMATCH')])
  assert.deepEqual(d.findings.map(x=>x.code),['CUSTOM_DOMAIN_PATH_FAILURE','CUSTOM_DOMAIN_UNAVAILABLE','PUBLIC_API_CORS_MISMATCH'])
  assert.equal(classifyInfrastructure([p('reader_vercel','UNKNOWN')]).status,'PARTIAL')
})
test('runner uses max 3 concurrency, single flight, cache, force cooldown, immutable copies', async () => {
  let time=1000, active=0, max=0, calls=0
  const runner=createInfrastructureRunner({env:{}, now:()=>time, probe:async target=>{calls++;active++;max=Math.max(max,active);await new Promise(r=>setImmediate(r));active--;return p(target.id,'HEALTHY')}})
  assert.equal(runner.getLatest(),null)
  const [a,b]=await Promise.all([runner.run(),runner.run({force:true})])
  const n=buildInfrastructureTargets({}).length
  assert.equal(calls,n);assert.ok(max<=3);assert.deepEqual(a,b)
  a.probes[0].status='FAILED';assert.equal(runner.getLatest().probes[0].status,'HEALTHY')
  await runner.run({force:true});assert.equal(calls,n)
  time+=60001;await runner.run({force:true});assert.equal(calls,n*2)
  time+=299999;await runner.run();assert.equal(calls,n*2)
  time+=2;await runner.run();assert.equal(calls,n*3)
})
