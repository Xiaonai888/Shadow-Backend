import test from 'node:test'
import assert from 'node:assert/strict'
import { integrateDiagnosis } from '../src/services/infrastructureDiagnostics/integratedDiagnosis.js'
import { createIncidentHistory } from '../src/services/infrastructureDiagnostics/incidentHistory.js'
import { createConfigurationHistory } from '../src/services/infrastructureDiagnostics/configurationHistory.js'
import { createInfrastructureDiagnostics } from '../src/services/infrastructureDiagnostics/diagnostics.service.js'
const baseTime = Date.parse('2026-12-07T00:00:00Z')
const stamp = n => new Date(baseTime + n*60000).toISOString()
const probe = (id,status,code='OK') => ({id,status,code})
const report = (n,status) => ({measured_at:stamp(n),scope:'backend-network',probes:[probe('cdn_image',status,'HTTP_ERROR')]})
const good = {status:'HEALTHY',complete:true,data:[],guard:{status:'HEALTHY',findings:[]}}
const deployments = Object.fromEntries(['reader_vercel','admin_vercel','render'].map(id=>[id,{status:'HEALTHY',data:{latest_attempt:{id:'deploy-1',state:'READY'}}}]))
const broad = {code:'BROAD_WORKER_ROUTE',severity:'HIGH',pattern:'*.shadowerabook.site/*',script:'shadow-character-media',potential_hosts:['cdn.shadowerabook.site']}
const badConfig = {routes:{...good,guard:{status:'DEGRADED',findings:[broad]}},dns:good}
test('R2 exists + CDN fails + broad route => suspected conflict, not confirmed cause',()=>{
  const result=integrateDiagnosis({probes:[probe('r2_object','HEALTHY'),probe('cdn_image','FAILED')]},badConfig,deployments)
  assert.equal(result.status,'FAILED'); assert.equal(result.findings[0].code,'CLOUDFLARE_WORKER_ROUTE_CONFLICT'); assert.equal(result.findings[0].confidence,'SUSPECTED'); assert.equal(result.automatic_repair,false)
})
test('route risk without failed CDN is configuration observation only',()=>{
  const result=integrateDiagnosis({probes:[probe('cdn_image','HEALTHY')]},badConfig,deployments)
  assert.equal(result.status,'DEGRADED'); assert(!result.findings.some(f=>f.code==='CLOUDFLARE_WORKER_ROUTE_CONFLICT'))
})
test('missing provider data never claims complete health',()=>assert.equal(integrateDiagnosis({probes:[probe('cdn_image','HEALTHY')]},{},{}).status,'PARTIAL'))
test('failed deploy attempt does not imply production failure',()=>{
  const result=integrateDiagnosis({probes:[probe('reader_domain','HEALTHY')]},{routes:good,dns:good},{...deployments,reader_vercel:{status:'HEALTHY',data:{latest_attempt:{state:'ERROR'}}}})
  assert.equal(result.status,'DEGRADED'); assert(result.findings.some(f=>f.code==='DEPLOYMENT_ATTEMPT_UNSUCCESSFUL'))
})
test('two distinct failures open once; two healthy samples recover once',()=>{
  const h=createIncidentHistory(); assert.deepEqual(h.observe(report(0,'FAILED')),[]); assert.deepEqual(h.observe(report(0,'FAILED')),[])
  assert.equal(h.observe(report(1,'FAILED'))[0].type,'INCIDENT_OPENED'); assert.deepEqual(h.observe(report(2,'FAILED')),[])
  assert.deepEqual(h.observe(report(3,'HEALTHY')),[]); assert.equal(h.observe(report(4,'HEALTHY'))[0].type,'INCIDENT_RECOVERED'); assert.deepEqual(h.snapshot(baseTime+4*60000).active,[])
})
test('unknown resets streak and cannot resolve an active incident',()=>{
  const h=createIncidentHistory(); h.observe(report(0,'FAILED')); h.observe(report(1,'UNKNOWN')); assert.deepEqual(h.observe(report(2,'FAILED')),[]); h.observe(report(3,'FAILED'))
  h.observe(report(4,'HEALTHY')); h.observe(report(5,'UNKNOWN')); assert.deepEqual(h.observe(report(6,'HEALTHY')),[]); assert.equal(h.snapshot(baseTime+6*60000).active.length,1)
})
test('short interval and out-of-order samples do not confirm incident',()=>{
  const h=createIncidentHistory(); h.observe(report(0,'FAILED')); assert.deepEqual(h.observe(report(.5,'FAILED')),[]); assert.deepEqual(h.observe(report(.25,'FAILED')),[]); assert.equal(h.observe(report(1,'FAILED'))[0].type,'INCIDENT_OPENED')
})
test('configuration reorder and partial response do not trigger drift',()=>{
  const h=createConfigurationHistory(), rows=[{pattern:'a/*',script:'one'},{pattern:'b/*',script:'two'}]
  const sample=(n,data,complete=true)=>({measured_at:stamp(n),configuration:{routes:{...good,data,complete}}})
  assert.deepEqual(h.observe(sample(0,rows)),[]); assert.deepEqual(h.observe(sample(1,[...rows].reverse())),[]); assert.deepEqual(h.observe(sample(2,[],false)),[])
  const changed=h.observe(sample(3,[rows[0]])); assert.equal(changed.length,1); assert.equal(changed[0].scope,'cloudflare_routes'); assert(!JSON.stringify(changed).includes('a/*'))
})
test('deployment state transition is logged once',()=>{
  const h=createConfigurationHistory(); h.observe({measured_at:stamp(0),deployments}); const failed={...deployments,reader_vercel:{status:'HEALTHY',data:{latest_attempt:{id:'deploy-1',state:'ERROR'}}}}
  assert.equal(h.observe({measured_at:stamp(1),deployments:failed}).length,1); assert.deepEqual(h.observe({measured_at:stamp(2),deployments:failed}),[])
})
test('runner coalesces requests, caches providers, reports timestamps',async()=>{
  let time=baseTime, runs=0, configs=0, deploys=0
  const service=createInfrastructureDiagnostics({now:()=>time, runner:{async run(){runs++;return report((time-baseTime)/60000,'FAILED')}},inspectCloudflare:async()=>{configs++;return badConfig},inspectDeployments:async()=>{deploys++;return deployments}})
  const [a,b]=await Promise.all([service.run(),service.run()]); assert.deepEqual(a,b); assert.equal(runs,1); assert.equal(configs,1); assert.equal(deploys,1)
  a.probes.length=0; assert.equal(service.getLatest().probes.length,1)
  time+=60000; const second=await service.run({force:true}); assert.equal(second.history.incidents.active.length,1); assert.equal(configs,1); assert.equal(second.provider_measured_at,stamp(0))
  time+=30*60000; await service.run(); assert.equal(configs,2)
})
test('provider inspection exception reports UNKNOWN, no raw exception',async()=>{
  const service=createInfrastructureDiagnostics({now:()=>baseTime,runner:{run:async()=>report(0,'HEALTHY')},inspectCloudflare:async()=>{throw Error('secret')},inspectDeployments:async()=>{throw Error('secret')}})
  const r=await service.run(); assert.equal(r.diagnosis.status,'PARTIAL'); assert(!JSON.stringify(r).includes('secret'))
})
