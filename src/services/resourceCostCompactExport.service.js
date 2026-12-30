import { getResourceCostCompactData } from './resourceCostCompactData.service.js'
import { prepareResourceCostFile } from './resourceCostExportFile.service.js'
import { getMonitoringSelfCostReport, monitoringSelfCostRows } from './monitoringSelfCostReport.service.js'

// Increment only when changing the actual full-zip contents, so already stored
// reports do not incorrectly reuse the previous 9-entry archive.
export const COMPACT_REPORT_VERSION = 'compact-v2-self-cost'
export const COMPACT_REPORT_ESTIMATE_MB = 24

function cell(v) {
  const value = v == null ? '' : String(v)
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/u.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"','""')}"`
}
function* csv(columns, rows) {
  yield '\uFEFF'+columns.map(cell).join(',')+'\r\n'
  for (const row of rows) yield columns.map(k=>cell(row[k])).join(',')+'\r\n'
}
const renderFields = ['total_bytes','http_response_bytes','service_initiated_bytes','websocket_response_bytes','private_link_bytes','observed_service_hours','breakdown_service_hours']
const appFields = ['application_count','application_bytes','application_errors','application_windows','application_attribution_windows']
const routeFields = ['rank_by','rank','feature','kind','direction','dependency','entry_point','route','target','count','bytes','errors']
function ranked(rows, rank_by) {return rows.map((r,i)=>({...r,rank_by,rank:i+1}))}
function markdown(report, selfCost) {
  const {days,attribution:a,coverage:c}=report
  const billingDays=days.filter(d=>d.verified_invoice_usd!==null)
  const invoice=billingDays.reduce((sum,d)=>sum+d.verified_invoice_usd,0)
  return [
    '# Shadow — Render Resource & Cost',
    `Range UTC: ${report.period.from} to ${report.period.to} (end exclusive).`,
    'Calendar: Asia/Phnom_Penh.',
    `Observed Render outbound bytes (whole measured hours only): ${report.totalRender??'unknown'}.`,
    `Best available Render outbound bytes (hourly or full-day archive, never both): ${report.selectedRender??'unknown'}.`,
    days.some(d=>d.application_windows>0)?`Application-observed events: ${a.totals.count}; bytes: ${a.totals.bytes}; errors: ${a.totals.errors}.`:'Application observations unavailable; not zero.',
    `Stored invoice observations: ${billingDays.length}/${days.length} date rows. ${billingDays.length ? `Recorded sum USD ${invoice.toFixed(2)} (not necessarily the full invoice).` : 'Actual USD charge unavailable; not zero.'}`,
    'Compute, CPU, RAM and billing allowance: historical data not available in these selected sources. No cost estimate is invented.',
    '',
    '## Interpretation',
    'Render.csv and Hourly.csv are provider measurements; application bytes and requests are diagnostic proxies, not provider billing. Do not sum them with Render bytes.',
    'Archived Render totals may replace incomplete hourly measurements for complete local dates when coverage is better; never add them to measured hourly totals.',
    'Daily summary values are independent saved totals and must not be added to application window totals.',
    'Requests in application rankings are observed events, including HTTP and dependency operations; not unique reader requests.',
    'Rankings show retained exact route groups from already-bounded monitoring. Others, unknown and overflow are included in reconciliation. A route omitted from the report is not necessarily unused.',
    `Ranking group cap reached: ${a.limited?'yes; rankings approximate':'no (source detail may still be capped)'}.`,
    `Source issues: ${c.issues.length}. Check Coverage.json and per-date status; missing measurements are not zero.`,
    '',
    '## Monitoring Self-Cost (observations only)',
    `Monitoring modules observed: ${selfCost?.coverage?.observed_modules ?? 0}/${selfCost?.coverage?.total_modules ?? 0}.`,
    'See MonitoringSelfCost.csv and MonitoringSelfCost.json. These are measurements from the current backend process since module startup, NOT totals for the selected report date range.',
    'Each operation can contain other operations. NEVER sum elapsed times, event counts or observed bytes into unique DB requests, Render traffic, or dollar charges.',
    'Actual provider request count, CPU time, and billed monitoring USD remain unknown. Missing counters are unknown, never zero.',
    'The snapshot is collected only while generating this report; no periodic sampling or new persistence request is added.',
    '',
    '## What to investigate',
    '1. Compare service-initiated bytes with outbound external-request groups at the same hours. Check fan-out, polling, repeated reads and background workers; the overlap is not proof of cause.',
    '2. Inspect high-byte HTTP routes for response size, pagination and cache opportunities.',
    '3. Inspect high-event routes separately for loops, duplicate fetches and retries.',
    '4. Compare equivalent days before and after changes using Render.csv and Hourly.csv. Check coverage and workload before interpreting a reduction.',
    '5. Use System Control for detailed errors, CPU/RAM evidence and worker diagnosis when available.',
    '6. Verify actual charges against Render billing, plan allowances and invoices.',
    ''
  ].join('\n')
}
export function compactReportEntries(report, selfCost = null) {
  const a=report.attribution
  const rankedRoutes=[...ranked(a.byBytes,'bytes'),...ranked(a.byRequests,'events')]
  const background=ranked(a.background,'bytes')
  const spikes=report.hours.filter(h=>h.total_bytes!==null).sort((x,y)=>y.total_bytes-x.total_bytes).slice(0,20).map((r,i)=>({rank:i+1,...r}))
  // Missing self-cost is explicitly 'not_collected', rather than an invented zero.
  const observation = selfCost || {
    schema: 'shadow-monitoring-self-cost-v1',
    observation_scope: 'not_collected',
    requested_report_period_applies: false,
    coverage: {total_modules: 0, observed_modules: 0, unavailable_modules: 0},
    note: 'No self-cost snapshot supplied.', modules: [],
  }
  const coverage={...report.coverage,period:report.period,application_reconciliation:{totals:a.totals,other_grouped:a.other,unknown:a.unknown,export_group_cap_overflow:a.overflow,exact_groups_not_in_any_top_list:a.omitted,feature_totals:a.featureTotals},monitoring_self_cost:{observation_scope:observation.observation_scope,observed_at:observation.observed_at||null,coverage:observation.coverage},notes:['Route lists overlap; do not sum ranking rows.','Background is a subset of the application rankings, not additional usage.','Top spikes are highest observed hours, not statistically verified anomalies.','No verified service inventory; expected service-hour coverage is relative to configured and observed services.','Monitoring Self-Cost is process-lifetime operation evidence; it is NOT provider billing or the selected date range.']}
  const selfCostColumns = ['module','status','operation','calls','successes','errors','in_flight','elapsed_ms_inclusive','max_ms','observed_bytes','process_started_at','note']
  return [
    ['Summary.md',()=>[markdown(report, observation)]],
    ['Render.csv',()=>csv(['date','period_start','period_end','full_day',...renderFields,'expected_service_hours','render_status','archived_render_bytes','archived_render_observed_hours','archived_render_coverage','selected_render_bytes','selected_render_source','verified_invoice_usd',...appFields,'expected_application_windows','application_status','saved_daily_count','saved_daily_bytes','saved_daily_errors','saved_daily_coverage'],report.days)],
    ['RenderServices.csv',()=>csv(['service_id',...renderFields],report.services)],
    ['Hourly.csv',()=>csv(['hour_utc','hour_ict',...renderFields,...appFields],report.hours)],
    ['TopRoutes.csv',()=>csv(routeFields,rankedRoutes)],
    ['BackgroundJobs.csv',()=>csv(routeFields,background)],
    ['TopFeatures.csv',()=>csv(['feature','dependency','kind','direction','entry_point','count','bytes','errors'],a.features)],
    ['TopHours.csv',()=>csv(['rank','hour_utc','hour_ict',...renderFields,...appFields],spikes)],
    ['Coverage.json',()=>[JSON.stringify(coverage,null,2)+'\n']],
    ['MonitoringSelfCost.csv',()=>csv(selfCostColumns,monitoringSelfCostRows(observation))],
    ['MonitoringSelfCost.json',()=>[JSON.stringify(observation,null,2)+'\n']],
  ]
}
export async function prepareResourceCostCompactDownload({from,to,asOf=new Date(),checkpoint=()=>{},onProgress=()=>{},onFileProgress=()=>{},client=null,readRows,serviceIds}={}) {
  const report=await getResourceCostCompactData({from,to,asOf,checkpoint,onProgress,client,readRows,serviceIds})
  checkpoint()
  // Local module snapshots only. A failed collector cannot break the cost report.
  const selfCost=await getMonitoringSelfCostReport()
  checkpoint()
  const file=await prepareResourceCostFile({entries:compactReportEntries(report,selfCost),zip:true,checkpoint,onProgress:onFileProgress})
  return {filename:`shadow-resource-cost_compact_${report.period.from.slice(0,10).replaceAll('-','')}.zip`,contentType:'application/zip',...file}
}
