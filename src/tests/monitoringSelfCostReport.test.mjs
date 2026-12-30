import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { getMonitoringSelfCostReport, monitoringSelfCostRows } from '../services/monitoringSelfCostReport.service.js'

test('self-cost normalizes counter naming without guessing provider requests or billed USD', async () => {
  let loads = 0
  const result = await getMonitoringSelfCostReport({
    collectors: [['one','./one.js','get'],['missing','./missing.js','get']],
    load: async path => { loads++; if (path.includes('missing')) throw Error('not found'); return {get:()=>({
      process_started_at:'2026-12-30T00:00:00.000Z',
      operations:{ a:{attempts:5,successes:4,errors:1,elapsed_ms:13,max_ms:4}, b:{calls:2,success:2,total_ms:9,max_ms:6} },
    })} },
    at:new Date('2026-12-30T02:00:00.000Z'),
  })
  assert.equal(loads,2)
  assert.equal(result.coverage.observed_modules,1)
  assert.equal(result.coverage.unavailable_modules,1)
  assert.equal(result.provider_request_count,null)
  assert.equal(result.billed_cost_usd,null)
  assert.equal(result.requested_report_period_applies,false)
  const rows=monitoringSelfCostRows(result)
  assert.equal(rows.length,3)
  assert.equal(rows[0].calls,5)
  assert.equal(rows[0].elapsed_ms_inclusive,13)
  assert.equal(rows[1].successes,2)
  assert.equal(rows[2].status,'collector_unavailable')
  assert.equal(rows[2].calls,null)
})

test('full-zip exports separate, non-additive self-cost JSON and CSV', async () => {
  const path = new URL('../services/resourceCostCompactExport.service.js',import.meta.url)
  const source = await readFile(path,'utf8')
  const body = source.replace(/^import .*\n/gm,'').replace(/\bexport (const|function|async function)\b/g,'$1') + '\nthis.compactReportEntries=compactReportEntries;this.prepareResourceCostCompactDownload=prepareResourceCostCompactDownload;this.COMPACT_REPORT_VERSION=COMPACT_REPORT_VERSION;'
  const fixtures = {
    period:{from:'2026-12-29T00:00:00.000Z',to:'2026-12-30T00:00:00.000Z'},
    days:[], hours:[], services:[], selectedRender:null, totalRender:null,
    attribution:{byBytes:[],byRequests:[],background:[],features:[],totals:{count:0,bytes:0,errors:0},limited:false,other:{},unknown:{},overflow:{},omitted:{},featureTotals:{}},
    coverage:{issues:[]},
  }
  const self = {schema:'shadow-monitoring-self-cost-v1',observation_scope:'current_backend_process_since_each_module_start',coverage:{observed_modules:1,total_modules:1,unavailable_modules:0},modules:[{module:'monitor',status:'observed',operations:[{operation:'snap',calls:3,successes:3,errors:0,elapsed_ms_inclusive:10}]}]}
  let observedEntries = null
  const sandbox = {
    Buffer, Date, JSON, Set, Map,
    getResourceCostCompactData:async()=>fixtures,
    getMonitoringSelfCostReport:async()=>self,
    monitoringSelfCostRows,
    prepareResourceCostFile:async ({entries,zip})=>{observedEntries=entries;assert.equal(zip,true);return {path:'/test',size:10,cleanup:async()=>{}}},
  }
  runInNewContext(body,sandbox,{filename:'resourceCostCompactExport.service.js'})
  assert.match(sandbox.COMPACT_REPORT_VERSION,/self-cost/)
  await sandbox.prepareResourceCostCompactDownload({checkpoint:()=>{}})
  assert.ok(observedEntries)
  assert.equal(observedEntries.length,11)
  const asMap=new Map(observedEntries)
  const selfJson=JSON.parse([...asMap.get('MonitoringSelfCost.json')()].join(''))
  const selfCsv=[...asMap.get('MonitoringSelfCost.csv')()].join('')
  const summary=[...asMap.get('Summary.md')()].join('')
  assert.equal(selfJson.billed_cost_usd,undefined)
  assert.match(selfCsv,/"monitor"/)
  assert.match(summary,/NOT totals for the selected report date range/)
  assert.match([...asMap.get('Coverage.json')()].join(''),/monitoring_self_cost/)
})
