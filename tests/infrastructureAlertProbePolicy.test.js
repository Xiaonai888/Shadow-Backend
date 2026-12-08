import test from 'node:test'
import assert from 'node:assert/strict'
import {criticalAlertChecks, criticalProbeObservation} from '../src/services/infrastructureDiagnostics/alertProbePolicy.js'

const sample = (status, healthy, failed, unknown, extra = {}) => ({
  id:'cdn_delivery', status, code:status === 'FAILED' ? 'CDN_MULTIPLE_IMAGES_FAILED' : 'OK',
  sample_count:healthy + failed + unknown, healthy_count:healthy, failed_count:failed, unknown_count:unknown, ...extra,
})
test('public and private critical scopes are disjoint, all is their union', () => {
  const pub=criticalAlertChecks('public'), priv=criticalAlertChecks('private'), all=criticalAlertChecks('all')
  assert.equal(pub.size,6); assert.deepEqual([...priv.keys()],['supabase_db'])
  assert.deepEqual([...all.keys()],[...pub.keys(),...priv.keys()]); assert(pub.has('cdn_delivery'))
  assert(!pub.has('cdn_image')); assert(!pub.has('reader_vercel')); assert.throws(()=>criticalAlertChecks('other'))
})
test('scope results cannot mutate shared policy',()=>{
  criticalAlertChecks('public').clear(); assert.equal(criticalAlertChecks('public').size,6)
})
test('regular critical probes preserve verified status and reject unknown',()=>{
  for(const id of ['reader_domain','admin_domain','render_health','public_api','cdn_dns','supabase_db']){
    assert.equal(criticalProbeObservation({id,status:'FAILED'}),'FAILED')
    assert.equal(criticalProbeObservation({id,status:'HEALTHY'}),'HEALTHY')
    assert.equal(criticalProbeObservation({id,status:'UNKNOWN'}),'UNKNOWN')
  }
})
test('single canary or direct preview never qualifies as critical outage',()=>{
  for(const id of ['cdn_image','r2_object','reader_vercel','admin_vercel','unrecognized']) assert.equal(criticalProbeObservation({id,status:'FAILED'}),'UNKNOWN')
})
test('two or three failed independent sampled covers qualifies as a symptom',()=>{
  assert.equal(criticalProbeObservation(sample('FAILED',0,2,0)),'FAILED')
  assert.equal(criticalProbeObservation(sample('FAILED',0,3,0)),'FAILED')
})
test('mixed or unknown covers never confirm outage or recovery',()=>{
  for(const p of [sample('FAILED',1,2,0),sample('FAILED',0,2,1),sample('HEALTHY',2,1,0),sample('UNKNOWN',3,0,0)]) assert.equal(criticalProbeObservation(p),'UNKNOWN')
})
test('recovery requires two or three healthy sampled covers',()=>{
  assert.equal(criticalProbeObservation(sample('HEALTHY',2,0,0)),'HEALTHY')
  assert.equal(criticalProbeObservation(sample('HEALTHY',3,0,0)),'HEALTHY')
  assert.equal(criticalProbeObservation(sample('HEALTHY',1,0,0)),'UNKNOWN')
})
test('missing, invalid, excessive, fractional or mismatched evidence stays unknown',()=>{
  for(const p of [null,{id:'cdn_delivery',status:'FAILED'},sample('FAILED',0,1,0),sample('FAILED',0,4,0),sample('FAILED',0,2.5,0),sample('FAILED',0,2,0,{sample_count:3}),sample('FAILED',0,2,0,{code:'HTTP_404'}),sample('FAILED',0,2,0,{unknown_count:-1}),sample('FAILED',0,2,0,{failed_count:'2'})]) assert.equal(criticalProbeObservation(p),'UNKNOWN')
})
