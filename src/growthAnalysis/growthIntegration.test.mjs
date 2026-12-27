import test from 'node:test'
import assert from 'node:assert/strict'
import {createGrowthIntegration} from './growthIntegration.service.js'

const db={from(){return {}},rpc(){return {}}}
const noop=()=>{}
function fakeRouter(){let paths=[];return {paths,get(p){paths.push(['GET',p])},post(p){paths.push(['POST',p])}}}
const express={Router:fakeRouter}
const rateLimit=()=>noop
const authenticate=noop
const logger={info:noop,error:noop}
const runtime={report:async()=>({}),actions:{},retention:{}}

test('all flags off: no DB, auth, router, timer or worker creation',async()=>{
  const i=createGrowthIntegration({env:{},express:null,db:null})
  assert.equal(i.router,null)
  assert.equal((await i.tick()).status,'disabled')
  assert.equal(i.status().status,'disabled')
})
test('API enabled mounts 14 guarded routes but no daily work',async()=>{
  const i=createGrowthIntegration({env:{SHADOW_GROWTH_API_ENABLED:'true'},
    db,express,rateLimit,authenticate,logger,factories:{createRuntime:()=>runtime}})
  assert.equal(i.router.paths.length,14)
  assert.equal(i.router.paths.filter(x=>x[1]==='/reports').length,1)
  assert.equal((await i.tick()).status,'disabled')
  assert.equal(i.api_enabled,true)
  assert.equal(i.job_enabled,false)
})
test('daily worker enabled does not require router or API',async()=>{
  let count=0
  const i=createGrowthIntegration({env:{SHADOW_GROWTH_DAILY_JOB_ENABLED:'true'},db,logger,
    factories:{createJob:()=>({runDue:async()=>{count++;return {status:'observed'}},state:()=>({running:false})})}})
  assert.equal(i.router,null)
  assert.equal((await i.tick()).status,'observed')
  assert.equal(count,1)
  assert.equal(i.status().daily.running,false)
})
test('cleanup cannot be enabled independently of daily worker',()=>{
  assert.throws(()=>createGrowthIntegration({env:{SHADOW_GROWTH_SNAPSHOT_CLEANUP_ENABLED:'true'}}),/GROWTH_CLEANUP_REQUIRES_DAILY_JOB/)
})
test('missing verified admin middleware fails closed on API enabling',()=>{
  assert.throws(()=>createGrowthIntegration({env:{SHADOW_GROWTH_API_ENABLED:'true'},db,express,rateLimit}),/GROWTH_ROUTE_DEPENDENCIES_REQUIRED/)
})
test('enabled features require backend client with bounded RPC and query support',()=>{
  assert.throws(()=>createGrowthIntegration({env:{SHADOW_GROWTH_DAILY_JOB_ENABLED:'true'},db:{}}),/GROWTH_DB_REQUIRED/)
})
test('no automatic tasks or calls at integration construction',()=>{
  let created=0,ran=0
  createGrowthIntegration({env:{SHADOW_GROWTH_DAILY_JOB_ENABLED:'true'},db,
    factories:{createJob:()=>{created++;return {runDue:()=>{ran++;return Promise.resolve({})}}}}})
  assert.equal(created,1)
  assert.equal(ran,0)
})

test('server mounts growth integration and reuses existing hourly tick', async () => {
  const { readFile } = await import('node:fs/promises')

  const server = await readFile(
    new URL('../../server.js', import.meta.url),
    'utf8'
  )

  assert.match(
    server,
    /import\s+\{\s*createGrowthIntegration\s*\}/
  )

  assert.match(
    server,
    /const growthIntegration\s*=\s*createGrowthIntegration\(/
  )

  assert.match(
    server,
    /authenticate:\s*requireAdminSession/
  )

  assert.match(
    server,
    /db:\s*lifecycleSupabase/
  )

  assert.match(
    server,
    /if\s*\(growthIntegration\.router\)\s*\{\s*app\.use\('\/api\/admin\/growth-analysis',\s*growthIntegration\.router\)/
  )

  assert.match(
    server,
    /if\s*\(!growthIntegration\.job_enabled\)\s*return/
  )

  assert.match(
    server,
    /startDistributionLifecycleScheduler\(\)\s*tickGrowth\(\)/
  )

  assert.match(
    server,
    /const characterViewPruneTimer\s*=\s*setInterval\(async\s*\(\)\s*=>\s*\{\s*tickGrowth\(\)/
  )
})
  const {readFile}=await import('node:fs/promises')
  const patch=await readFile(new URL('../../patches/Shadow-Growth-Batch09-server-integration.patch',import.meta.url),'utf8')
  assert.match(patch,/\+import \{ createGrowthIntegration \}/)
  assert.match(patch,/\+if \(growthIntegration\.router\) \{/)
  assert.match(patch,/\+  app\.use\('\/api\/admin\/growth-analysis'/)
  assert.match(patch,/\+    tickGrowth\(\)/)
  assert.doesNotMatch(patch,/^\+.*setInterval/m)
  assert.doesNotMatch(patch,/^[-+].*getPublicStoryById/m)
})
