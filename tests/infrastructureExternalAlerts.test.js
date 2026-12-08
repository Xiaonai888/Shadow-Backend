import test from 'node:test'
import assert from 'node:assert/strict'
import {planExternalAlert,publicObservation,formatExternalAlert,sendExternalTelegram,validateState} from '../scripts/infrastructureExternalAlerts.mjs'
const now=Date.parse('2026-12-08T03:00:00Z')
const ids=['reader_domain','admin_domain','render_health','public_api','cdn_dns','cdn_delivery','cdn_image','admin_vercel']
const date=n=>new Date(n).toISOString()
const probe=(id,status)=>({id,status,...(id==='cdn_delivery'?{code:status==='FAILED'?'CDN_MULTIPLE_IMAGES_FAILED':'OK',sample_count:3,healthy_count:status==='HEALTHY'?3:0,failed_count:status==='FAILED'?3:0,unknown_count:status==='UNKNOWN'?3:0}:{})})
function report(failed=[],unknown=[],at=now-60000,repeated=failed){return {scope:'github-actions-external-public-network',measured_at:date(at),rechecked_at:failed.length?date(at+60000):null,first_checks:ids.map(id=>probe(id,failed.includes(id)?'FAILED':unknown.includes(id)?'UNKNOWN':'HEALTHY')),rechecks:failed.map(id=>probe(id,repeated.includes(id)?'FAILED':'HEALTHY')),confirmed_failed_checks:repeated}}
const initial={version:1,status:'HEALTHY',observed_at:date(now-120000),run_id:'1'}
const outage={...initial,status:'OUTAGE'}
const plan=(r,previous=initial,opts={})=>planExternalAlert({report:r,previous,runId:'2',now,...opts})
test('explicit healthy initialization is silent',()=>{assert.equal(plan(report(),null,{initialize:true}).alert,null);assert.throws(()=>plan(report(),null));assert.throws(()=>plan(report(['render_health']),null,{initialize:true}))})
test('confirmed Render failure sends once across runs',()=>{const r=plan(report(['render_health']));assert.equal(r.alert.kind,'OUTAGE');assert.deepEqual(r.alert.failed,['render_health']);assert.equal(plan(report(['render_health'],[],now),r.state,{now:now+60000}).alert,null)})
test('all critical public checks healthy yields a recovery once',()=>{const r=plan(report([],['admin_vercel']),outage);assert.equal(r.alert.kind,'HEALTHY');assert.equal(plan(report([],[],now),r.state).alert,null)})
test('unknown or transient failed probe cannot clear active incident',()=>{assert.equal(plan(report([],['reader_domain']),outage).state.status,'OUTAGE');assert.equal(plan(report(['reader_domain'],[],now-60000,[]),outage).alert,null)})
test('single missing image is not an external outage',()=>assert.equal(plan(report(['cdn_image'])).alert,null))
test('group simultaneous public failures, never report preview direct failures',()=>{const result=plan(report(['reader_domain','public_api','admin_vercel']));assert.deepEqual(result.alert.failed,['reader_domain','public_api']);assert.match(formatExternalAlert(result.alert),/root cause is not yet confirmed/)})
test('reject fabricated repeat interval and stale report',()=>{const r=report(['render_health']);r.rechecked_at=r.measured_at;assert.throws(()=>publicObservation(r,now));assert.throws(()=>publicObservation(report([],[],now-16*60000),now))})
test('out-of-order observation cannot overwrite state',()=>assert.deepEqual(plan(report([],[],now-180000),outage),{state:outage,alert:null}))
test('unknown fields in state are not retained and invalid state rejected',()=>{assert.deepEqual(validateState({...initial,secret:'no'}),initial);assert.throws(()=>validateState({...initial,run_id:'not-a-run'}))})
test('sender uses only fixed message and private destination, rejects ambiguous delivery without retry',async()=>{const event=plan(report(['render_health'])).alert;let calls=0;const env={SHADOW_INFRA_EXTERNAL_BOT_TOKEN:'123:mock_token',SHADOW_INFRA_EXTERNAL_CHAT_ID:'-100123'};await sendExternalTelegram(event,{env,fetchImpl:async (url,opts)=>{calls++;assert.equal(opts.redirect,'error');assert.equal(JSON.parse(opts.body).chat_id,'-100123');assert(!JSON.parse(opts.body).text.includes('mock_token'));return {ok:true,json:async()=>({ok:true})}}});await assert.rejects(sendExternalTelegram(event,{env,fetchImpl:async()=>{calls++;throw Error('secret')} }),{message:'TELEGRAM_DELIVERY_UNCONFIRMED'});assert.equal(calls,2)})

test('external alert confirms repeated multi-image failure and names the symptom',()=>{
  const result=plan(report(['cdn_delivery']))
  assert.deepEqual(result.alert.failed,['cdn_delivery']);assert.match(formatExternalAlert(result.alert),/Multiple public story covers/)
  assert.equal(plan(report(['cdn_delivery'],[],now),result.state,{now:now+60000}).alert,null)
})
test('malformed or mixed samples in either measurement never confirm CDN outage',()=>{
  for(const collection of ['first_checks','rechecks']){
    const r=report(['cdn_delivery']);const p=r[collection].find(x=>x.id==='cdn_delivery');p.healthy_count=1;p.failed_count=2
    assert.equal(plan(r).alert,null);assert.equal(plan(r,outage).state.status,'OUTAGE')
  }
})
test('recovery requires valid healthy multi-image evidence',()=>{
  const r=report();r.first_checks=r.first_checks.filter(p=>p.id!=='cdn_delivery');assert.equal(plan(r,outage).alert,null)
  assert.equal(plan(report([],['cdn_delivery']),outage).alert,null)
  assert.equal(plan(report(),outage).alert.kind,'HEALTHY')
})
