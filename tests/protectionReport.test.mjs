import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { protectionRuleFor, inspectProtectionPayload, readerAuthEvidence, protectionFinding } from '../src/services/protectionReportRules.service.js'
import { createProtectionReportMonitor } from '../src/services/protectionReport.service.js'

const episode = protectionRuleFor('GET','/api/public/stories/story-id/episodes/episode-id')
const legacy = protectionRuleFor('GET','/api/books/episodes/private-id')
const list = protectionRuleFor('GET','/api/books/private-id/episodes?include_content=true')
const catalogue = protectionRuleFor('GET','/api/public/stories?sort=latest')
const T = Date.UTC(2026,11,26,8)
const observation = (rule, extra={}) => ({ rule, status:200, auth:'no_authorization', payload:'content_field_present', memberEnabled:false, supabaseCalls:1, responseBytes:250, closeReason:'finish', now:T, ...extra })

test('route matching is GET-only and returns fixed labels, including legacy and modern reading', () => {
  assert.equal(episode.id,'episode_read')
  assert.equal(legacy.id,'legacy_episode')
  assert.equal(list.id,'legacy_episode_list')
  assert.equal(catalogue.id,'story_catalogue')
  assert.equal(protectionRuleFor('GET','/api/public/stories/distribution-pool').id,'distribution_pool')
  assert.equal(protectionRuleFor('GET','/api/public/stories/x/episodes/y/view'),null)
  assert.equal(protectionRuleFor('POST','/api/public/stories/x/episodes/y'),null)
  assert.equal(protectionRuleFor('GET','/api/admin/search-insights/protection-report'),null)
  assert.equal(legacy.route,'GET /api/books/episodes/:id')
})

test('payload inspection distinguishes content, manga pages, metadata, and bounded list samples', () => {
  assert.equal(inspectProtectionPayload(episode,{ok:true,episode:{content:'secret story'}},200),'content_field_present')
  assert.equal(inspectProtectionPayload(episode,{ok:true,episode:{pages:[{url:'private-image'}]}},200),'content_field_present')
  assert.equal(inspectProtectionPayload(episode,{ok:true,episode:{title:'metadata',content:''}},200),'no_content_field_observed')
  assert.equal(inspectProtectionPayload(episode,{ok:false,episode:{content:''}},423),'not_observed')
  assert.equal(inspectProtectionPayload(list,{ok:true,episodes:[{content:'secret'}]},200),'content_field_present')
  const many = Array.from({length:33},()=>({title:'metadata'}))
  many[32].content='outside sample'
  assert.equal(inspectProtectionPayload(list,{ok:true,episodes:many},200),'list_sample_incomplete')
  assert.equal(inspectProtectionPayload(list,{ok:true,episodes:[{title:'metadata'}]},200),'no_content_field_observed')
})

test('credential evidence does not confuse a supplied bearer header with a reader account', () => {
  const fake = { headers:{authorization:'Bearer secret-token'} }
  assert.equal(readerAuthEvidence({headers:{}},200),'no_authorization')
  assert.equal(readerAuthEvidence(fake,200,()=>{throw Error('invalid')}),'credential_invalid')
  assert.equal(readerAuthEvidence(fake,200,()=>({type:'reader',user_id:'private-user'})),'reader_jwt_only')
  assert.equal(readerAuthEvidence(fake,200,()=>({type:'admin',admin_id:'private-admin'})),'non_reader_jwt')
  assert.equal(readerAuthEvidence(fake,401,()=>{throw Error('must not verify denial')}),'credential_unverified')
  assert.equal(readerAuthEvidence({...fake,user:{type:'reader',user_id:'private-user'}},200,()=>{throw Error('must not reverify middleware')}),'reader_middleware')
})

test('guest story content is confirmed; successful metadata and expected 429 are not leaks', () => {
  assert.equal(protectionFinding(legacy, observation(legacy)),'confirmed_uncredentialed_content')
  assert.equal(protectionFinding(episode, observation(episode,{auth:'credential_invalid'})),'confirmed_uncredentialed_content')
  assert.equal(protectionFinding(episode, observation(episode,{auth:'reader_jwt_only'})),'observed_success')
  assert.equal(protectionFinding(catalogue, observation(catalogue,{payload:'successful_json'})),'observed_success')
  assert.equal(protectionFinding(catalogue, observation(catalogue,{payload:'successful_json',memberEnabled:true})),'review_member_gate_success')
  assert.equal(protectionFinding(episode, observation(episode,{status:429})),'rate_limited')
  assert.equal(protectionFinding(episode, observation(episode,{status:401,supabaseCalls:0})),'access_denied')
  assert.equal(protectionFinding(episode, observation(episode,{status:401,supabaseCalls:3})),'denied_with_supabase_activity')
  assert.equal(protectionFinding(list, observation(list,{payload:'list_sample_incomplete'})),'observed_success')
})

test('report preserves findings and costs without retaining identifiers or payloads', () => {
  const m = createProtectionReportMonitor({ clock:()=>T })
  m.observe(observation(legacy))
  m.observe(observation(episode,{auth:'credential_invalid',supabaseCalls:2}))
  m.observe(observation(episode,{status:401,payload:'not_observed',supabaseCalls:0,responseBytes:100}))
  m.observe(observation(episode,{status:429,payload:'not_observed',supabaseCalls:0,responseBytes:100}))
  m.observe(observation(episode,{closeReason:'aborted',responseBytes:10000}))
  const report = m.snapshot({now:T+1,passive:{rows:[{route:'GET /api/public/stories/private-id/episodes',page:'WEB:/private-user',rapid_repeat_requests:4},{route:'GET /api/users/private-user',rapid_repeat_requests:999}]},optimization:{rows:[{kind:'HTTP',route:'GET /api/public/stories/:id/episodes',repeated_signatures:3,repeat_supabase_calls:2,repeat_response_bytes:100}]}})
  assert.equal(report.summary.requests,4)
  assert.equal(report.summary.confirmed_content_responses,2)
  assert.equal(report.summary.supabase_calls,3)
  assert.equal(report.summary.response_bytes,700)
  assert.equal(report.summary.blocked_responses,2)
  assert.equal(report.summary.rate_limited_responses,1)
  assert.equal(report.findings.length,2)
  assert.equal(report.coverage.incomplete_requests,1)
  assert.equal(report.existing_request_signals.length,1)
  assert.equal(report.existing_request_signals[0].rapid_repeat_requests,4)
  const serialized = JSON.stringify(report)
  for (const secret of ['private-id','private-user','secret story','secret-token','private-image']) assert.ok(!serialized.includes(secret))
})

test('expired windows do not survive reporting; no traffic is not a safety result', () => {
  const m = createProtectionReportMonitor({clock:()=>T})
  m.observe(observation(episode))
  assert.equal(m.snapshot({now:T+60*60000}).summary.requests,0)
  assert.equal(m.snapshot({now:T+60*60000}).coverage.window_coverage,'no_observations')
  assert.equal(m.snapshot({now:T+60*60000,diagnosticEnabled:false}).coverage.window_coverage,'disabled')
})

test('capped detail never loses aggregate request/confirmed counts', () => {
  const m = createProtectionReportMonitor({clock:()=>T})
  const paths = ['/api/public/stories','/api/public/stories/a','/api/public/stories/a/episodes','/api/public/stories/a/recommendations','/api/public/stories/distribution-pool','/api/public/shadow-exclusive/stories','/api/public/shadow-exclusive/stories/a','/api/public/weekly-updates','/api/public/story-updates','/api/public/latest-episodes']
  for (const path of paths) for (const auth of ['no_authorization','reader_middleware','reader_jwt_only','credential_invalid','credential_unverified','non_reader_jwt']) {
    m.observe(observation(protectionRuleFor('GET',path),{auth,payload:'successful_json'}))
  }
  m.observe(observation(legacy))
  const r = m.snapshot({now:T+1})
  assert.equal(r.summary.requests,61)
  assert.equal(r.summary.confirmed_content_responses,1)
  assert.equal(r.routes.reduce((n,x)=>n+x.requests,0),61)
  assert.ok(r.coverage.dropped_group_observations>0)
  assert.equal(r.coverage.window_coverage,'partial')
})

test('report cache is bounded to fixed ranges; data source is read at most once in 15 minutes', () => {
  let now = T, reads=0
  const m = createProtectionReportMonitor({clock:()=>now})
  const options = { diagnosticEnabled:true, memberEnabled:false, readExisting:()=>{reads++;return {}} }
  const first = m.report(60,options)
  now += 14*60000
  assert.equal(m.report(60,options),first)
  assert.equal(reads,1)
  now += 60000
  assert.notEqual(m.report(60,options),first)
  assert.equal(reads,2)
  assert.throws(()=>m.report(1000,options),RangeError)
})

test('integration is attached only to existing request diagnostics and permission-protected GET', () => {
  const diagnostic = readFileSync(new URL('../src/services/trafficDiagnostic.service.js',import.meta.url),'utf8')
  const route = readFileSync(new URL('../src/routes/adminSearchInsights.routes.js',import.meta.url),'utf8')
  assert.match(diagnostic,/observeProtectionReport\(\{/)
  assert.match(diagnostic,/inspectProtectionPayload\(protectionRule, body, status\)/)
  assert.match(route,/router\.get\('\/protection-report', requireAdminPermission\('system_control\.view'\), adminSearchReadLimit/)
  assert.match(route,/Cache-Control', 'private, no-store'/)
})
