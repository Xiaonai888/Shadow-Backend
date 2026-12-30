import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// Isolate the two integration points to verify they do not add database reads,
// timers, or hard dependencies on optional, process-local collectors.
const root = await mkdtemp(join(tmpdir(), 'shadow-monitoring-admin-'))
after(async () => rm(root, { recursive: true, force: true }))
await mkdir(join(root, 'sharedMonitoring'), { recursive: true })
await writeFile(join(root, 'package.json'), '{"type":"module"}\n')
for (const file of ['resourceCostHealth.service.js', 'resourceCostReportData.service.js']) {
  const source = await readFile(new URL(`../services/${file}`, import.meta.url), 'utf8')
  await writeFile(join(root, file), source)
}
const stubs = {
  'resourceCostUploadAudit.service.js': 'export const getResourceCostUploadAuditHealth = () => ({pending_attempts:0,failed_flushes:0,overflow_events:0});\n',
  'monitoringSelfCostReport.service.js': 'export async function getMonitoringSelfCostReport(){ return {coverage:{total_modules:11,observed_modules:0,unavailable_modules:11}} }\n',
  'resourceCostMath.service.js': 'export const resourceCostRange=(from,to)=>({from,to}); export const resourceCostTimestamp=d=>Date.parse(d);\n',
  'resourceCostSummary.service.js': 'export const buildResourceCostSummary=({from,to})=>({period:{from,to},days:[],service_ids:[],accuracy:{}});\n',
  'memoryGuard.service.js': 'export const getMemoryGuardSnapshot=()=>({available_mb:512});\n',
  'sharedMonitoring/sharedMonitoringRender.service.js': 'export async function readSharedMonitoringRender(){return {rows:[]}}\n',
  'sharedMonitoring/sharedMonitoringProviders.service.js': 'export async function readSharedMonitoringProviders(){return {rows:[]}}\n',
  'sharedMonitoring/sharedMonitoringApplication.service.js': 'export async function readSharedMonitoringApplication(){return {rows:[],coverage:{status:"observed",windows:0,source_types:[]}}}\n',
}
for (const [name, source] of Object.entries(stubs)) {
  await writeFile(join(root, name), source)
}
const { getResourceCostHealth } = await import(pathToFileURL(join(root, 'resourceCostHealth.service.js')))
const { getResourceCostReport } = await import(pathToFileURL(join(root, 'resourceCostReportData.service.js')))

function healthClient(calls) {
  return { from(table) {
    calls.push(table)
    return {
      select() { return this }, eq() { return this }, order() { return this },
      async limit() { return { data: [], error: null } },
    }
  } }
}
function reportClient(calls) {
  return { from(table) {
    calls.push(table)
    return {
      select() { return this }, gte() { return this }, lt() { return this },
      eq() { return this }, order() { return this }, range() { return this },
      then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject) },
    }
  } }
}
const sample = {
  schema: 'shadow-monitoring-self-cost-v1',
  coverage: { total_modules: 11, observed_modules: 11, unavailable_modules: 0 },
  billed_cost_usd: null,
  provider_request_count: null,
  requested_report_period_applies: false,
  modules: [{ module: 'archive_index', status: 'observed', operations: [] }],
}

test('health keeps its five existing DB reads and adds separate self-cost field', async () => {
  const calls = []
  const health = await getResourceCostHealth({
    client: healthClient(calls), providerState: {}, uploadHealth: {},
    now: '2026-12-30T03:00:00Z', monitoringSelfCost: async () => sample,
  })
  assert.equal(calls.length, 5)
  assert.equal(health.monitoring_self_cost, sample)
  assert.ok(health.providers && health.sources && health.upload_queue)
  assert.equal(health.verified_complete, false)
})

test('health collector error is isolated and is unknown rather than zero', async () => {
  const calls = []
  const health = await getResourceCostHealth({
    client: healthClient(calls), providerState: {}, uploadHealth: {},
    monitoringSelfCost: async () => { throw new Error('unavailable') },
  })
  assert.equal(calls.length, 5)
  assert.equal(health.monitoring_self_cost, null)
  assert.equal(health.database_readable, true)
})

test('summary keeps existing DB reads and does not add self-cost to provider totals', async () => {
  const calls = []
  const report = await getResourceCostReport({
    from: '2026-12-29T00:00:00.000Z', to: '2026-12-30T00:00:00.000Z',
    asOf: '2026-12-30T03:00:00.000Z', includeApplication: false,
  }, { client: reportClient(calls), monitoringSelfCost: async () => sample })
  assert.deepEqual(calls, ['resource_cost_upload_hourly', 'heavy_media_jobs'])
  assert.equal(report.monitoring_self_cost, sample)
  assert.equal(report.sources.upload.rows, 0)
  assert.equal(report.sources.provider.rows, 0)
  assert.equal(report.accuracy.direct_manga_object_bytes_are_not_render_egress, true)
  assert.equal(Object.keys(report).includes('renderHourlyRows'), false)
})

test('summary still succeeds if self-cost collection fails', async () => {
  const calls = []
  const report = await getResourceCostReport({
    from: '2026-12-29T00:00:00.000Z', to: '2026-12-30T00:00:00.000Z',
    asOf: '2026-12-30T03:00:00.000Z', includeApplication: false,
  }, { client: reportClient(calls), monitoringSelfCost: async () => { throw new Error('collector missing') } })
  assert.equal(report.monitoring_self_cost, null)
  assert.deepEqual(calls, ['resource_cost_upload_hourly', 'heavy_media_jobs'])
  assert.ok(Array.isArray(report.days))
})
