import test from 'node:test'
import assert from 'node:assert/strict'
import { createProtectionReportMonitor, getClosedProtectionReport } from '../src/services/protectionReport.service.js'
import { protectionRuleFor } from '../src/services/protectionReportRules.service.js'
import { makeProtectionArchiveRow, HISTORY_WINDOW_MS } from '../src/services/protectionReportHistoryModel.service.js'

const sampleRule=protectionRuleFor('GET','/api/books/episodes/episode-example')
const writerId='00000000-0000-4000-8000-000000000001'

test('actual exported closed-window reader has strict aligned range', () => {
  const end=Math.floor(Date.now()/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS
  const from=new Date(end-HISTORY_WINDOW_MS).toISOString()
  const to=new Date(end).toISOString()
  const report=getClosedProtectionReport({from,to})
  assert.equal(report.from,from)
  assert.equal(report.to,new Date(end-1).toISOString())
  assert.equal(report.window_minutes,15)
  assert.throws(()=>getClosedProtectionReport({from,to:new Date(end+1000).toISOString()}),/closed window/)
})

test('historical read must preserve newer evidence in the observer', () => {
  const end=Math.floor(Date.now()/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS
  const monitor=createProtectionReportMonitor({clock:()=>end-2*HISTORY_WINDOW_MS})
  for (const at of [end-2000,end+1000]) monitor.observe({rule:sampleRule,status:200,auth:'no_authorization',payload:'content_field_present',memberEnabled:true,supabaseCalls:1,responseBytes:500,closeReason:'finish',now:at})
  const historic=monitor.snapshot({minutes:15,now:end-1})
  assert.equal(historic.summary.requests,1)
  assert.equal(monitor.snapshot({minutes:15,now:end+1000}).summary.requests,2)
  const row=makeProtectionArchiveRow(historic,{from:new Date(end-HISTORY_WINDOW_MS).toISOString(),to:new Date(end).toISOString(),writerId})
  assert.ok(row)
  assert.equal(row.payload.summary.requests,1)
  assert.equal(row.payload.summary.confirmed_content_responses,1)
})

test('a missing or disabled diagnostic cannot be called proof of safety', () => {
  const end=Math.floor(Date.now()/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS
  const monitor=createProtectionReportMonitor({clock:()=>end-2*HISTORY_WINDOW_MS})
  const snapshot=monitor.snapshot({minutes:15,now:end-1,diagnosticEnabled:false})
  assert.equal(snapshot.coverage.window_coverage,'disabled')
  const row=makeProtectionArchiveRow(snapshot,{from:new Date(end-HISTORY_WINDOW_MS).toISOString(),to:new Date(end).toISOString(),writerId})
  assert.equal(row,null)
})
