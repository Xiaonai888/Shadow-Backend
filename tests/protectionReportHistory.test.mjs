import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createProtectionReportMonitor } from '../src/services/protectionReport.service.js'
import { protectionRuleFor } from '../src/services/protectionReportRules.service.js'
import { archiveWindow, historyRange, makeProtectionArchiveRow, aggregateProtectionHistory, HISTORY_WINDOW_MS as W, HISTORY_MAX_ROWS, HISTORY_MAX_FINDINGS } from '../src/services/protectionReportHistoryModel.service.js'
import { createProtectionHistoryStore } from '../src/services/protectionReportHistoryStore.service.js'
import { createProtectionHistoryRuntime } from '../src/services/protectionReportHistoryRuntime.service.js'

const END=Date.UTC(2026,11,26,8)
const WRITER='11111111-1111-4111-8111-111111111111'
const WRITER2='22222222-2222-4222-8222-222222222222'
const iso=n=>new Date(n).toISOString()
const legacy=protectionRuleFor('GET','/api/books/episodes/abc')
function evidence(bounds=archiveWindow(END),{empty=false,loaded,diagnosticEnabled=true,many=false}={}){
  const start=Date.parse(bounds.from),end=Date.parse(bounds.to)
  const m=createProtectionReportMonitor({clock:()=>loaded??start-1000})
  const observe=(rule,extra={})=>m.observe({rule,status:200,auth:'no_authorization',payload:'content_field_present',memberEnabled:true,supabaseCalls:1,responseBytes:111,closeReason:'finish',now:start+100,...extra})
  if(!empty)observe(legacy)
  if(many){
    for(const path of ['/api/public/stories','/api/public/stories/a','/api/public/stories/a/episodes','/api/public/stories/a/recommendations','/api/public/stories/distribution-pool','/api/public/shadow-exclusive/stories','/api/public/shadow-exclusive/stories/a','/api/public/weekly-updates','/api/public/story-updates','/api/public/latest-episodes']){
      for(const auth of ['no_authorization','credential_invalid','credential_unverified','non_reader_jwt'])observe(protectionRuleFor('GET',path),{auth,payload:'successful_json'})
    }
  }
  return m.snapshot({minutes:15,now:end-1,diagnosticEnabled,memberEnabled:true})
}
const rowFor=(end=END,writerId=WRITER,options)=>makeProtectionArchiveRow(evidence(archiveWindow(end),options),{...archiveWindow(end),writerId})
const rangeFor=(from=END-W,to=END)=>historyRange({from:iso(from),to:iso(to)},END+1000)
function fakeStore(){
  const rows=new Map()
  return {rows,writes:0,reads:0,prunes:0,failWrite:false,failRead:false,failPrune:false,removeCount:0,
    async write(items){this.writes++;for(const row of items){const key=row.window_start+'|'+row.writer_id;if(!rows.has(key))rows.set(key,row)}if(this.failWrite)throw Error('unknown outcome')},
    async read(range){this.reads++;if(this.failRead)throw Error('unavailable');return {rows:[...rows.values()].filter(r=>r.window_start>=range.from&&r.window_end<=range.to),truncated:false}},
    async prune(){this.prunes++;if(this.failPrune)throw Error('unavailable');return this.removeCount}}
}
test('closed window preserves actual Batch 01 counts and removes unknown private fields',()=>{
  const bounds=archiveWindow(END),r=evidence(bounds)
  r.token='private-token';r.findings[0].content='private-story'
  const row=makeProtectionArchiveRow(r,{...bounds,writerId:WRITER})
  assert.equal(row.payload.summary.confirmed_content_responses,1)
  assert.equal(row.payload.summary.response_bytes,111)
  assert.equal(row.window_end,bounds.to)
  assert.ok(!JSON.stringify(row).includes('private-'))
  assert.throws(()=>makeProtectionArchiveRow({...r,to:bounds.to},{...bounds,writerId:WRITER}),/exact closed/)
  r.findings[0].auth='unknown'
  assert.throws(()=>makeProtectionArchiveRow(r,{...bounds,writerId:WRITER}))
})
test('disabled, empty, restart and late startup remain unknown rather than evidence of safety',()=>{
  assert.equal(rowFor(END,WRITER,{empty:true}),null)
  assert.equal(rowFor(END,WRITER,{diagnosticEnabled:false}),null)
  assert.equal(rowFor(END,WRITER,{loaded:END}),null)
  const row=rowFor(END,WRITER,{loaded:END-W+10})
  assert.equal(row.payload.coverage.partial,true)
  const result=aggregateProtectionHistory({rows:[],range:rangeFor()})
  assert.equal(result.coverage.status,'no_stored_observations')
  assert.equal(result.coverage.missing_windows,1)
  assert.equal(result.coverage.partial,true)
})
test('detail cap retains exact summary and reports partial coverage',()=>{
  const row=rowFor(END,WRITER,{many:true})
  assert.ok(row.payload.summary.finding_groups>HISTORY_MAX_FINDINGS)
  assert.equal(row.payload.findings.length,HISTORY_MAX_FINDINGS)
  assert.equal(row.payload.coverage.detail_capped,true)
  const r=aggregateProtectionHistory({rows:[row],range:rangeFor()})
  assert.equal(r.summary.requests,row.payload.summary.requests)
  assert.equal(r.coverage.status,'partial')
  assert.equal(r.coverage.capped_rows,1)
})
test('dedup immutable writer-window, combine different windows and writers, reject invalid rows',()=>{
  const row=rowFor(),other=rowFor(END,WRITER2),earlier=rowFor(END-W)
  const bad=structuredClone(row);bad.payload.summary.requests=999
  const r=aggregateProtectionHistory({rows:[row,row,other,earlier,bad],range:rangeFor(END-3*W),truncated:true})
  assert.equal(r.summary.requests,3)
  assert.equal(r.summary.finding_groups_observed_across_windows,3)
  assert.equal(r.findings[0].requests,3)
  assert.equal(r.coverage.stored_windows,2)
  assert.equal(r.coverage.missing_windows,1)
  assert.equal(r.coverage.duplicate_rows_ignored,1)
  assert.equal(r.coverage.invalid_rows,1)
  assert.equal(r.coverage.writer_count,2)
  assert.equal(r.coverage.query_capped,true)
})
test('range is limited to closed aligned windows and retention',()=>{
  assert.equal(rangeFor().expected_windows,1)
  for(const [from,to] of [[END-W+1,END],[END,END+W],[END-25*3600000,END],[END-31*86400000,END-31*86400000+W],[END,END]])assert.throws(()=>rangeFor(from,to))
  assert.throws(()=>aggregateProtectionHistory({rows:Array(HISTORY_MAX_ROWS+1),range:rangeFor()}))
})
test('history runtime is inert, saves bounded windows, no overlap and retries ambiguous writes',async()=>{
  const store=fakeStore(),runtime=createProtectionHistoryRuntime({store,readClosedWindow:evidence,clock:()=>END+1000,writerId:WRITER})
  assert.equal(store.writes,0)
  store.failWrite=true
  const first=runtime.flushCompleted()
  assert.equal((await runtime.flushCompleted()).status,'busy')
  assert.equal((await first).status,'write_failed')
  assert.equal(runtime.status().pending_windows,3)
  assert.equal(store.rows.size,3)
  store.failWrite=false
  assert.equal((await runtime.flushCompleted()).status,'saved')
  assert.equal(store.rows.size,3)
  assert.equal(runtime.status().running,false)
  assert.equal((await runtime.flushCompleted()).status,'idle')
  assert.equal(store.writes,2)
})
test('persistent failure bounds pending backlog and reports dropped windows',async()=>{
  const store=fakeStore();store.failWrite=true
  let now=END+1000
  const runtime=createProtectionHistoryRuntime({store,readClosedWindow:evidence,clock:()=>now,writerId:WRITER})
  for(let i=0;i<8;i++){await runtime.flushCompleted();now+=W}
  assert.equal(runtime.status().pending_windows,4)
  assert.ok(runtime.status().dropped_pending_windows>0)
  assert.equal(runtime.status().last_error_code,'PROTECTION_HISTORY_WRITE')
})
test('capture errors and disabled mode are explicit, no database work on disabled runtime',async()=>{
  const store=fakeStore()
  let enabled=false
  const runtime=createProtectionHistoryRuntime({store,readClosedWindow:()=>{throw Error('private')},enabled:()=>enabled,clock:()=>END+1000,writerId:WRITER})
  assert.equal((await runtime.flushCompleted()).status,'disabled')
  assert.equal((await runtime.cleanupIfDue()).status,'disabled')
  enabled=true
  assert.equal((await runtime.flushCompleted()).status,'capture_failed')
  assert.equal(runtime.status().capture_failures,3)
  assert.equal(store.writes,0)
})
test('existing cache coalesces requests, isolates returned data, never caches errors as zero',async()=>{
  const store=fakeStore(),runtime=createProtectionHistoryRuntime({store,readClosedWindow:evidence,clock:()=>END+1000,writerId:WRITER})
  await runtime.flushCompleted()
  const input=archiveWindow(END)
  store.failRead=true
  await assert.rejects(runtime.readHistory(input))
  store.failRead=false
  const [a,b]=await Promise.all([runtime.readHistory(input),runtime.readHistory(input)])
  assert.equal(store.reads,2)
  a.summary.requests=99
  assert.equal(b.summary.requests,1)
  assert.equal((await runtime.readHistory(input)).summary.requests,1)
  assert.equal(store.reads,2)
  await assert.rejects(runtime.readHistory({from:iso(END),to:iso(END+W)}))
  assert.equal(store.reads,2)
})
test('retention is scheduled only, bounded, retries failures, no cleanup loop',async()=>{
  const store=fakeStore();let now=END+1000
  const runtime=createProtectionHistoryRuntime({store,readClosedWindow:evidence,clock:()=>now,writerId:WRITER})
  store.removeCount=500
  assert.equal((await runtime.cleanupIfDue()).backlog,true)
  assert.equal((await runtime.cleanupIfDue()).status,'not_due')
  now+=W;store.removeCount=2
  assert.equal((await runtime.cleanupIfDue()).backlog,false)
  now+=W
  assert.equal((await runtime.cleanupIfDue()).status,'not_due')
  now+=6*3600000;store.failPrune=true
  assert.equal((await runtime.cleanupIfDue()).status,'prune_failed')
  assert.equal((await runtime.cleanupIfDue()).status,'not_due')
  now+=3600000;store.failPrune=false
  assert.equal((await runtime.cleanupIfDue()).status,'pruned')
  assert.equal(store.prunes,4)
})
test('existing Supabase client adapter uses bounded query, immutable upsert and sanitized errors',async()=>{
  const calls=[];let data=[],error=null
  const chain={then(resolve){resolve({data,error})}}
  for(const method of ['upsert','select','gte','lt','lte','order','limit','abortSignal'])chain[method]=(...args)=>{calls.push([method,...args]);return chain}
  const client={from(name){calls.push(['from',name]);return chain},rpc(name){calls.push(['rpc',name]);return chain}}
  const store=createProtectionHistoryStore(client)
  await store.write([rowFor()])
  assert.deepEqual(calls.find(c=>c[0]==='upsert')[2],{onConflict:'window_start,writer_id',ignoreDuplicates:true})
  data=Array(HISTORY_MAX_ROWS+1).fill(rowFor())
  const result=await store.read(rangeFor())
  assert.equal(result.rows.length,HISTORY_MAX_ROWS)
  assert.equal(result.truncated,true)
  assert.deepEqual(calls.find(c=>c[0]==='limit'),['limit',HISTORY_MAX_ROWS+1])
  assert.deepEqual(calls.find(c=>c[0]==='lt'),['lt','window_start',iso(END)])
  data=500;assert.equal(await store.prune(),500)
  error={code:'42P01',message:'secret credential'}
  await assert.rejects(store.read(rangeFor()),e=>e.code==='PROTECTION_HISTORY_READ'&&!e.message.includes('secret'))
})
test('migration has service-role-only permissions, deduplication and bounded retention',()=>{
  const sql=readFileSync(new URL('../SQL/20261226_protection_report_history_v1.sql',import.meta.url),'utf8')
  assert.match(sql,/primary key \(window_start, writer_id\)/i)
  assert.match(sql,/enable row level security/i)
  assert.match(sql,/grant select, insert, delete .* to service_role/i)
  assert.match(sql,/security invoker/i)
  assert.match(sql,/interval '30 days'/i)
  assert.match(sql,/limit 500/i)
})
